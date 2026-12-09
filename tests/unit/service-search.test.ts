// Book Service: search by job, packages vs single jobs, and "Something else"
import { describe, expect, it } from 'vitest';
import {
  BASE_MOTORCYCLE_SERVICES,
  OTHER_SERVICE_ID,
  SERVICE_JOIN,
  matchServiceSearch,
  otherRequestOf,
  otherServiceText,
} from '../../src/utils/serviceCatalog';

const cvt = BASE_MOTORCYCLE_SERVICES.find((s) => s.title === 'CVT Cleaning')!;
const oil = BASE_MOTORCYCLE_SERVICES.find((s) => s.title === 'Change Oil')!;

describe('service search', () => {
  it('finds a package by a job it includes, and says which job', () => {
    expect(matchServiceSearch(cvt, 'air filter')).toEqual({ match: true, viaInclusion: 'Air filter check' });
  });

  it('a name match needs no extra line', () => {
    expect(matchServiceSearch(cvt, 'cvt')).toEqual({ match: true, viaInclusion: null });
    expect(matchServiceSearch(oil, 'gear oil')).toEqual({ match: true, viaInclusion: null });
  });

  it('no match, and an empty search shows everything', () => {
    expect(matchServiceSearch(oil, 'air filter').match).toBe(false);
    expect(matchServiceSearch(oil, '  ').match).toBe(true);
  });
});

describe('"Something else"', () => {
  it('is saved with what the rider wrote, without breaking the service list', () => {
    const text = otherServiceText('Air filter, cleaning [rush] | please\nthanks');
    expect(text).toBe('Something else: Air filter cleaning rush please thanks');
    expect(['CVT Cleaning', text].join(SERVICE_JOIN).split(SERVICE_JOIN)).toHaveLength(2);
  });

  it('reads back from a saved ticket', () => {
    expect(otherRequestOf('Something else: Air filter cleaning')).toBe('Air filter cleaning');
    expect(otherRequestOf(OTHER_SERVICE_ID)).toBe('');
    expect(otherRequestOf('CVT Cleaning')).toBeNull();
  });
});
