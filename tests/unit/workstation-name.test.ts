import { describe, expect, it } from 'vitest';
import { bayDisplay, bayLabel, bayList, bayName } from '../../src/utils/workshopBays';

describe('workstation names on screen', () => {
  it('tickets keep the stored "Bay 01" label, screens say "Workstation 01"', () => {
    expect(bayLabel(1)).toBe('Bay 01');
    expect(bayName(1)).toBe('Workstation 01');
    expect(bayList(3).map((b) => [b.id, b.name])).toEqual([
      ['Bay 01', 'Workstation 01'],
      ['Bay 02', 'Workstation 02'],
      ['Bay 03', 'Workstation 03'],
    ]);
  });

  it('shows old stored values with the new word, and nothing when not assigned', () => {
    expect(bayDisplay('Bay 04')).toBe('Workstation 04');
    expect(bayDisplay('bay-7')).toBe('Workstation 07');
    expect(bayDisplay('Bay Assignment Pending')).toBeNull();
    expect(bayDisplay('')).toBeNull();
    expect(bayDisplay(null)).toBeNull();
  });
});
