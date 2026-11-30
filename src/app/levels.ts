export const maxLevel = 10;

export function levelRules(level: number) {
  const pairs = Math.min(8, 4 + Math.floor((level - 1) / 2));
  return {
    pairs,
    attempts: pairs * 3 - Math.floor((level - 1) / 3),
    tapGoal: 9 + level * 2,
    tapSeconds: Math.max(12, 18 - Math.floor(level / 2)),
    tapWindow: Math.max(500, 1700 - level * 120),
    sequenceGoal: 2 + level,
    flashInterval: Math.max(340, 740 - level * 40),
    mathGoal: 4 + level,
    mathSeconds: 32 - level,
  };
}
