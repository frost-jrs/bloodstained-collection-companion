/** Bounded UE4 tagged-property parser. No dependency on game DLLs. */
// Layouts stay out of the public JSON snapshot. The editor uses original byte
// spans, preserving every property it does not explicitly change.
const layouts = new WeakMap();
export function propertyLayout(properties) { return layouts.get(properties); }
export class SaveFormatError extends Error {
  constructor(message, offset) { super(`${message}${offset === undefined ? '' : ` (offset 0x${offset.toString(16)})`}`); this.name = 'SaveFormatError'; }
}
export class BinaryReader {
  constructor(buffer, offset = 0, end = buffer.length) { this.buffer = buffer; this.offset = offset; this.end = end; }
  ensure(n) { if (!Number.isSafeInteger(n) || n < 0 || this.offset + n > this.end) throw new SaveFormatError(`Unexpected end of data: need ${n} bytes`, this.offset); }
  bytes(n) { this.ensure(n); const b = this.buffer.subarray(this.offset, this.offset + n); this.offset += n; return b; }
  u8() { return this.bytes(1)[0]; }
  u16() { return this.bytes(2).readUInt16LE(); }
  i32() { return this.bytes(4).readInt32LE(); }
  u32() { return this.bytes(4).readUInt32LE(); }
  f32() { return this.bytes(4).readFloatLE(); }
  count(max = 1000000) { const n = this.i32(); if (n < 0 || n > max) throw new SaveFormatError(`Invalid count ${n}`, this.offset - 4); return n; }
  string() {
    const n = this.i32();
    if (n === 0) return '';
    if (Math.abs(n) > 1048576) throw new SaveFormatError(`Invalid FString length ${n}`, this.offset - 4);
    const b = this.bytes(Math.abs(n) * (n < 0 ? 2 : 1));
    if (b[b.length - 1] !== 0 || (n < 0 && b[b.length - 2] !== 0)) throw new SaveFormatError('Unterminated FString', this.offset - b.length);
    return b.subarray(0, b.length - (n < 0 ? 2 : 1)).toString(n < 0 ? 'utf16le' : 'utf8');
  }
}
export function decodeSave(input) {
  if (!Buffer.isBuffer(input) || input.length < 32 || input.length > 32 * 1024 * 1024) throw new SaveFormatError('Save size outside supported range');
  const buffer = Buffer.from(input);
  const encoded = buffer.toString('ascii', 0, 4) !== 'GVAS';
  if (encoded) for (let i = 0; i < buffer.length; i++) buffer[i] ^= (i + 0x3a) % 0xff;
  if (buffer.toString('ascii', 0, 4) !== 'GVAS') throw new SaveFormatError('Not a supported Bloodstained/UE4 GVAS save');
  return { buffer, encoded };
}
function guidFlag(r) { const flag = r.u8(); if (flag > 1) throw new SaveFormatError('Invalid property GUID flag', r.offset - 1); if (flag) r.bytes(16); }
function scalar(r, type, depth) {
  switch (type) {
    case 'NameProperty': case 'StrProperty': case 'ObjectProperty': case 'SoftObjectProperty': return r.string();
    case 'IntProperty': return r.i32();
    case 'UInt32Property': return r.u32();
    case 'FloatProperty': return r.f32();
    case 'DoubleProperty': return r.bytes(8).readDoubleLE();
    case 'Int64Property': return r.bytes(8).readBigInt64LE().toString();
    case 'UInt64Property': return r.bytes(8).readBigUInt64LE().toString();
    case 'ByteProperty': return r.u8();
    case 'BoolProperty': return r.u8() !== 0;
    case 'StructProperty': return readProperties(r, depth + 1);
    default: throw new SaveFormatError(`Unsupported container element ${type}`, r.offset);
  }
}
export function readProperties(r, depth = 0) {
  if (depth > 32) throw new SaveFormatError('Property nesting too deep', r.offset);
  const result = Object.create(null);
  const tags = new Map();
  layouts.set(result, tags);
  for (let count = 0; count < 100000; count++) {
    const start = r.offset;
    const name = r.string();
    if (name === 'None') return result;
    if (!name) throw new SaveFormatError('Empty property name', r.offset);
    const type = r.string(), sizeOffset = r.offset, size = r.count(32 * 1024 * 1024), index = r.i32();
    let structType, innerType, keyType, valueType, bool, enumType;
    if (type === 'StructProperty') { structType = r.string(); r.bytes(16); }
    else if (type === 'ArrayProperty' || type === 'SetProperty') innerType = r.string();
    else if (type === 'MapProperty') { keyType = r.string(); valueType = r.string(); }
    else if (type === 'BoolProperty') bool = r.u8() !== 0;
    else if (type === 'ByteProperty' || type === 'EnumProperty') enumType = r.string();
    guidFlag(r);
    r.ensure(size);
    const valueStart = r.offset, end = r.offset + size, v = new BinaryReader(r.buffer, r.offset, end);
    let value;
    if (type === 'BoolProperty') value = bool;
    else if (type === 'ArrayProperty') {
      const n = v.count();
      if (innerType === 'ByteProperty') value = v.bytes(n);
      else if (innerType === 'StructProperty') {
        // Array struct header is itself an inner FPropertyTag.
        v.string(); v.string(); v.bytes(8); v.string(); v.bytes(16); guidFlag(v);
        value = Array.from({ length: n }, () => readProperties(v, depth + 1));
      } else value = Array.from({ length: n }, () => scalar(v, innerType, depth));
    } else if (type === 'MapProperty') {
      const removed = v.count();
      for (let i = 0; i < removed; i++) scalar(v, keyType, depth);
      const n = v.count(); value = [];
      for (let i = 0; i < n; i++) value.push({ key: scalar(v, keyType, depth), value: scalar(v, valueType, depth) });
    } else if (type === 'StructProperty') {
      if (['Vector', 'Rotator'].includes(structType)) value = { x: v.f32(), y: v.f32(), z: v.f32() };
      else if (structType === 'Vector2D') value = { x: v.f32(), y: v.f32() };
      else if (structType === 'LinearColor') value = { r: v.f32(), g: v.f32(), b: v.f32(), a: v.f32() };
      else if (structType === 'Color') value = [...v.bytes(4)];
      else if (structType === 'Guid') value = v.bytes(16).toString('hex');
      else if (structType === 'DateTime' || structType === 'Timespan') value = v.bytes(8).readBigInt64LE().toString();
      else value = readProperties(v, depth + 1);
    } else if (type === 'ByteProperty' && enumType && enumType !== 'None') value = v.string();
    else if (type === 'EnumProperty') value = v.string();
    else if (['NameProperty','StrProperty','ObjectProperty','IntProperty','UInt32Property','FloatProperty','DoubleProperty','Int64Property','UInt64Property','ByteProperty'].includes(type)) value = scalar(v, type, depth);
    else value = { unsupportedType: type, raw: v.bytes(size) };
    if (!value?.unsupportedType && v.offset !== end && type !== 'BoolProperty') throw new SaveFormatError(`Property ${name} consumed ${v.offset - r.offset}/${size} bytes`, v.offset);
    r.offset = end;
    const key = index ? `${name}[${index}]` : name;
    if (Object.hasOwn(result, key)) throw new SaveFormatError(`Duplicate property ${key}`, r.offset);
    result[key] = value;
    tags.set(key, { start, end, sizeOffset, valueStart, size, type, index, structType, innerType, keyType, valueType, enumType });
  }
  throw new SaveFormatError('Too many properties', r.offset);
}
export function parseGvas(input) {
  const { buffer, encoded } = decodeSave(input), r = new BinaryReader(buffer);
  r.bytes(4); const saveVersion = r.i32();
  if (saveVersion !== 2) throw new SaveFormatError(`Unsupported GVAS version ${saveVersion}`);
  const packageVersion = r.i32();
  const engine = { major: r.u16(), minor: r.u16(), patch: r.u16(), build: r.u32(), branch: r.string() };
  const customVersionFormat = r.i32(), n = r.count(10000);
  r.bytes(n * 20);
  const className = r.string();
  const properties = readProperties(r);
  return { header: { saveVersion, packageVersion, engine, customVersionFormat, className, encoded }, properties, document: { buffer, propertiesEnd: r.offset, tags: propertyLayout(properties) } };
}
