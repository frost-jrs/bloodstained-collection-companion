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
  const role = characterRole(save?.info?.playerType), marker = save?.diagnostics?.characterMarker;
  const expectedMarker = { miriam: 1, zangetsu: 6 }[role.roleId];
  if (marker !== undefined && expectedMarker !== undefined && marker !== expectedMarker) {
    return { ...role, roleId: 'unknown', collectionSupported: false,
      roleLabel: `角色未知（${role.playerType}，角色标记 ${marker} 与枚举不一致）` };
  }
  return role;
}

export function slotCharacterMetadata(save) {
  return { ...saveCharacterRole(save),
    character: save?.info?.characterName || '', mode: save?.info?.gameMode || null,
    level: Number.isInteger(save?.info?.level) && save.info.level >= 0 ? save.info.level : null,
    metadataError: null };
}
