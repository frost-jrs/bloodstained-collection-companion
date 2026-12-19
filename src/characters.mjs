// CharacterName is a player nickname. Role identity comes only from PlayerType.
const ROLES = new Map([
  ['EPBGameModePlayer::Miriam', ['miriam', 'Miriam']],
  ['EPBGameModePlayer::Zangetsu', ['zangetsu', 'Zangetsu']],
  ['EPBGameModePlayer::Aurora', ['aurora', 'Aurora']],
  ['EPBGameModePlayer::Bloodless', ['bloodless', 'Bloodless']],
]);

export function characterRole(playerType) {
  const value = typeof playerType === 'string' && playerType ? playerType : null;
  const role = ROLES.get(value);
  return { playerType: value, roleId: role?.[0] ?? 'unknown',
    roleLabel: role?.[1] ?? (value ? `角色未知（${value}）` : '角色未知'),
    collectionSupported: role?.[0] === 'miriam' };
}

export function saveCharacterRole(save) {
  if (save?.kind === 'classic2') return { roleId: 'dominique', roleLabel: '多米尼克', playerType: null, collectionSupported: false };
  // InventoryData's byte before the skill list is an opaque separator, not a
  // character enum. BloodSaved preserves it as _magicByte1; real Miriam saves
  // use multiple values (including 1 and 9) after normal game saves.
  return characterRole(save?.info?.playerType);
}

export function slotCharacterMetadata(save) {
  return { ...saveCharacterRole(save),
    character: save?.info?.characterName || '', mode: save?.info?.gameMode || null,
    level: Number.isInteger(save?.info?.level) && save.info.level >= 0 ? save.info.level : null,
    metadataError: null };
}
