export const genders = ['masculine', 'feminine', 'neuter', 'common'] as const;
export const animacies = ['animate', 'inanimate'] as const;
export const aspects = ['imperfective', 'perfective', 'biaspectual'] as const;
// A verb can be marked for motion before its direction is known.
export const motions = ['unspecified', 'unidirectional', 'multidirectional'] as const;

export type LemmaGrammar = {
  gender?: (typeof genders)[number] | null;
  animacy?: (typeof animacies)[number] | null;
  aspect?: (typeof aspects)[number] | null;
  motion?: (typeof motions)[number] | null;
};

export type GrammarChoices = {
  [K in keyof LemmaGrammar]?: readonly NonNullable<LemmaGrammar[K]>[];
};

export const genderLabels = { masculine: 'm', feminine: 'f', neuter: 'n', common: 'm/f' };

export function grammarLabel({ gender, animacy, aspect, motion }: LemmaGrammar, full = false) {
  return [
    gender && (full ? gender : genderLabels[gender]),
    animacy,
    aspect,
    motion && (motion === 'unspecified' ? 'motion' : motion + ' motion'),
  ].filter(Boolean).join(', ');
}

// Omit unset fields in reader tokens and exports, which can contain thousands of entries.
export function lemmaGrammar({ gender, animacy, aspect, motion }: LemmaGrammar): LemmaGrammar {
  return {
    ...(gender && { gender }),
    ...(animacy && { animacy }),
    ...(aspect && { aspect }),
    ...(motion && { motion }),
  };
}
