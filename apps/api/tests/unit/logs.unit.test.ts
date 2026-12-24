import { normalizeTagNames, buildTsQuery } from '../../src/services/logs.js';
import { getLogsQuerySchema } from '../../src/routes/logs.js';

describe('Logs pure helpers', () => {
  describe('buildTsQuery', () => {
    it('returns null for undefined, empty, whitespace, or symbol-only input', () => {
      expect(buildTsQuery(undefined)).toBeNull();
      expect(buildTsQuery('')).toBeNull();
      expect(buildTsQuery('   \t\n  ')).toBeNull();
      expect(buildTsQuery('!!! &&& ||| () :* ""')).toBeNull();
    });

    it('converts unquoted words to prefix terms joined with &', () => {
      expect(buildTsQuery('auth')).toBe('auth:*');
      expect(buildTsQuery('  docker   postgres  ')).toBe(
        'docker:* & postgres:*',
      );
    });

    it('converts quoted text into exact phrase (<->)', () => {
      expect(buildTsQuery('"docker container"')).toBe('(docker <-> container)');
      expect(buildTsQuery('"docker container" postgres')).toBe(
        '(docker <-> container) & postgres:*',
      );
    });

    it('strips symbols so raw operators never reach to_tsquery', () => {
      expect(buildTsQuery("100% worker_pool'; DROP TABLE logs;--")).toBe(
        '100:* & worker:* & pool:* & DROP:* & TABLE:* & logs:*',
      );
    });
  });

  describe('normalizeTagNames', () => {
    it('trims, drops empty strings, and deduplicates case-insensitively keeping first casing', () => {
      expect(
        normalizeTagNames([
          ' Docker ',
          'postgres',
          'docker',
          '',
          '  ',
          'POSTGRES',
        ]),
      ).toEqual(['docker', 'POSTGRES']);
    });
  });
});

describe('getLogsQuerySchema', () => {
  it('applies defaults when query is empty', () => {
    const parsed = getLogsQuerySchema.parse({});
    expect(parsed).toEqual({
      sort: 'newest',
      page: 1,
      limit: 10,
    });
  });

  it('converts empty strings to undefined for optional filters', () => {
    const parsed = getLogsQuerySchema.parse({
      q: '',
      type: '',
      project: '',
      tags: '',
      from: '',
      to: '',
    });
    expect(parsed.q).toBeUndefined();
    expect(parsed.type).toBeUndefined();
    expect(parsed.project).toBeUndefined();
    expect(parsed.tags).toBeUndefined();
    expect(parsed.from).toBeUndefined();
    expect(parsed.to).toBeUndefined();
  });

  it('parses comma-separated tags and coerces page/limit', () => {
    const parsed = getLogsQuerySchema.parse({
      tags: ' docker , postgres , ',
      page: '3',
      limit: '25',
      sort: 'oldest',
    });
    expect(parsed.tags).toEqual(['docker', 'postgres']);
    expect(parsed.page).toBe(3);
    expect(parsed.limit).toBe(25);
    expect(parsed.sort).toBe('oldest');
  });

  it('rejects invalid type, sort, date format, or out-of-range limit', () => {
    expect(getLogsQuerySchema.safeParse({ type: 'invalid' }).success).toBe(
      false,
    );
    expect(getLogsQuerySchema.safeParse({ sort: 'random' }).success).toBe(
      false,
    );
    expect(getLogsQuerySchema.safeParse({ from: '2026/01/01' }).success).toBe(
      false,
    );
    expect(getLogsQuerySchema.safeParse({ limit: '100' }).success).toBe(false);
    expect(getLogsQuerySchema.safeParse({ page: '0' }).success).toBe(false);
  });
});
