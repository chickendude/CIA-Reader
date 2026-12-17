import type { Match } from './workshop.js';

export const relationTypes = ['related', 'aspect', 'motion'] as const;
export type RelationType = (typeof relationTypes)[number];
export type RelationRule = {
  type: RelationType;
  label: string;
  parts?: string[];
  heading: (target: Match) => string;
};
export type Relation = { type: RelationType; targetId: string; note: string | null };
export type RelatedWord = Relation & { target: Match };
export type RelationReview = { type: RelationType; spelling: string };

export const relatedWord: RelationRule = {
  type: 'related',
  label: 'Related word',
  heading: () => 'Related words',
};
export const russianCounterparts: RelationRule[] = [
  {
    type: 'aspect',
    label: 'Aspect counterpart',
    parts: ['VERB', 'AUX'],
    heading: () => 'Counterparts',
  },
  {
    type: 'motion',
    label: 'Motion counterpart',
    parts: ['VERB', 'AUX'],
    heading: () => 'Counterparts',
  },
];

export function allows(rule: RelationRule, pos: string) {
  return !rule.parts || rule.parts.includes(pos);
}
