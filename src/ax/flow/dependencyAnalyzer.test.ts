import { describe, expect, it } from 'vitest';
import {
  analyzeStateDependencies,
  analyzeStateDependencyMetadata,
  deriveReadsState,
} from './dependencyAnalyzer.js';

describe('analyzeStateDependencies', () => {
  it('extracts direct state property reads without invoking the mapper', () => {
    let called = false;
    const dependencies = analyzeStateDependencies((state: any) => {
      called = true;
      return {
        a: state.input,
        b: state.other,
      };
    });

    expect(called).toBe(false);
    expect(dependencies).toEqual(['input', 'other']);
  });

  it('extracts destructured top-level state reads', () => {
    const dependencies = analyzeStateDependencies((state: any) => {
      const { first, second: renamed } = state;
      return { first, renamed };
    });

    expect(dependencies).toEqual(['first', 'second']);
  });

  it('extracts reads from the actual mapper parameter name', () => {
    const dependencies = analyzeStateDependencies((s: any) => ({
      prompt: `${s.title}: ${s.body}`,
    }));

    expect(dependencies).toEqual(['title', 'body']);
  });

  it('extracts destructured function parameters', () => {
    const dependencies = analyzeStateDependencies(
      ({ first, second: renamed }: any) => ({ first, renamed })
    );

    expect(dependencies).toEqual(['first', 'second']);
  });

  it('marks unknown state access as unsafe for planning', () => {
    const key = 'dynamicKey';
    const analysis = analyzeStateDependencyMetadata((state: any) => ({
      value: state[key],
    }));

    expect(analysis.dependencies).toEqual([]);
    expect(analysis.isSafe).toBe(false);
  });

  it('keeps mixed direct and computed reads behind a barrier', () => {
    const key = 'dynamic';
    expect(
      analyzeStateDependencyMetadata(($s: any) => [$s.$price, $s[key]])
    ).toEqual({
      dependencies: ['$price'],
      isSafe: false,
    });
    expect(
      analyzeStateDependencyMetadata(
        ({ price, ...rest }: any) => price + rest[key]
      ).isSafe
    ).toBe(false);
    expect(
      analyzeStateDependencyMetadata(function read(s: any) {
        const dynamic = s[key];
        return [s.price].map((value) => value + dynamic);
      }).isSafe
    ).toBe(false);
  });

  it('only schedules simple derive callbacks by their input field alone', () => {
    expect(deriveReadsState(async (value, index) => value + index)).toBe(false);
    expect(
      deriveReadsState(
        (value, index = Number(0), state = { price: 0 }) =>
          value + index + state.price
      )
    ).toBe(true);
    expect(deriveReadsState((value, ...args) => value + args[1].price)).toBe(
      true
    );
  });

  it('keeps constant mappers safe for planning', () => {
    const analysis = analyzeStateDependencyMetadata(() => ({
      value: 'constant',
    }));

    expect(analysis.dependencies).toEqual([]);
    expect(analysis.isSafe).toBe(true);
  });

  it('returns an empty list when there is no safe static signal', () => {
    const dependencies = analyzeStateDependencies(() => ({
      staticValue: 'ok',
    }));

    expect(dependencies).toEqual([]);
  });
});
