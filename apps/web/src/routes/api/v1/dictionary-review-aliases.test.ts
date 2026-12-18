// @vitest-environment node
import { expect, it } from 'vitest';
import * as merge from './chapters/[id]/word-merge/+server.js';
import * as previousMerge from './chapters/[id]/hindi-merge/+server.js';
import { GET as queue } from './texts/[id]/review/ai-queue/+server.js';
import { GET as previousQueue } from './texts/[id]/hindi-review/ai-queue/+server.js';
import { PATCH as choose } from './tokens/[id]/context/+server.js';
import { PATCH as previousChoose } from './tokens/[id]/hindi-context/+server.js';
import { POST as check } from './tokens/[id]/context/ai/+server.js';
import { POST as previousCheck } from './tokens/[id]/hindi-context/ai/+server.js';

it('keeps all original review URLs on the same authenticated handlers', () => {
  for (const method of ['GET', 'POST', 'DELETE'] as const) {
    expect(previousMerge[method]).toBe(merge[method]);
  }
  expect(previousQueue).toBe(queue);
  expect(previousChoose).toBe(choose);
  expect(previousCheck).toBe(check);
});
