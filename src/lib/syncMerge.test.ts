import { describe, expect, it } from 'vitest';
import { isIdBearingArray, mergeIdArrays } from './syncMerge';

const soccer = { id: 't1', title: 'TEST Soccer practice', updatedAt: 1 };
const soccerMoved = { id: 't1', title: 'TEST Soccer practice moved', updatedAt: 2 };
const dentist = { id: 't2', title: 'TEST Dentist', updatedAt: 3 };

describe('mergeIdArrays', () => {
  it('A15: keeps a local-only edit and a server-only TEST Dentist add', () => {
    const { merged, conflicts } = mergeIdArrays([soccer], [soccerMoved], [soccer, dentist]);
    expect(merged).toEqual([soccerMoved, dentist]);
    expect(conflicts).toEqual([]);
  });

  it('keeps a local deletion unless the server changed that item after the base', () => {
    const extra = { id: 't3', title: 'TEST Library books', updatedAt: 1 };
    const extraEdited = { id: 't3', title: 'TEST Library books due', updatedAt: 4 };
    const deletedUnchanged = mergeIdArrays([soccer, extra], [soccer], [soccer, extra]);
    expect(deletedUnchanged.merged).toEqual([soccer]);

    const deletedButServerEdited = mergeIdArrays([soccer, extra], [soccer], [soccer, extraEdited]);
    expect(deletedButServerEdited.merged).toEqual([soccer, extraEdited]);
  });

  it('lets the newer updatedAt win when both sides changed the same item', () => {
    const serverEdit = { id: 't1', title: 'TEST Soccer practice late', updatedAt: 5 };
    const olderLocal = { id: 't1', title: 'TEST Soccer practice early', updatedAt: 4 };
    const localNewer = mergeIdArrays([soccer], [soccerMoved], [{ ...soccer, title: 'TEST Soccer practice server', updatedAt: 1 }]);
    expect(localNewer.merged).toEqual([soccerMoved]);
    expect(localNewer.conflicts).toEqual([]);

    const serverNewer = mergeIdArrays([soccer], [olderLocal], [serverEdit]);
    expect(serverNewer.merged).toEqual([serverEdit]);
    expect(serverNewer.conflicts).toEqual([]);
  });

  it('keeps the server item and returns the local copy when both changed without a usable updatedAt', () => {
    const base = { id: 't1', title: 'TEST Soccer practice' };
    const local = { id: 't1', title: 'TEST Soccer practice local' };
    const server = { id: 't1', title: 'TEST Soccer practice server' };
    const { merged, conflicts } = mergeIdArrays([base], [local], [server]);
    expect(merged).toEqual([server]);
    expect(conflicts).toEqual([{ itemId: 't1', local, server }]);
  });

  it('treats equal timestamps as a server win with a review note', () => {
    const local = { id: 't1', title: 'TEST local', updatedAt: 4 };
    const server = { id: 't1', title: 'TEST server', updatedAt: 4 };
    const { merged, conflicts } = mergeIdArrays([soccer], [local], [server]);
    expect(merged).toEqual([server]);
    expect(conflicts).toEqual([{ itemId: 't1', local, server }]);
  });

  it('keeps a local-only add and a server deletion of an unchanged item', () => {
    const added = { id: 't4', title: 'TEST Pack lunch', updatedAt: 2 };
    const { merged, conflicts } = mergeIdArrays([soccer], [soccer, added], []);
    expect(merged).toEqual([added]);
    expect(conflicts).toEqual([]);
  });

  it('does not treat a string list as an id-bearing array', () => {
    expect(isIdBearingArray(['TEST Dentist'])).toBe(false);
    expect(isIdBearingArray([])).toBe(true);
    expect(isIdBearingArray([{ id: 't1', title: 'TEST Dentist' }])).toBe(true);
  });
});
