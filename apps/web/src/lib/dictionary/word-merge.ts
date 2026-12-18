export type WordMerge = {
  first: number;
  last: number;
  surface: string;
  /** The lookup spelling can differ from the printed text. */
  joined?: string;
  lemmaId: string;
  headword: string;
  pos: string;
};

export type MergeToken = { idx: number; surface: string; isWord: boolean };

export type MergeSelection = Pick<WordMerge, 'first' | 'last' | 'lemmaId' | 'surface'>;
export type WordMergePreview = WordMerge & { definition: string | null };
export type WordMergeSpan = Pick<WordMerge, 'first' | 'last' | 'surface'> & { joined: string };
export type WordMergeStep = WordMergeSpan & {
  canExtend: boolean;
  matches: WordMergePreview[];
};
