import { describe, expect, it } from 'vitest';
import { publicConfigScript } from '@/app/runtime-config';

describe('publicConfigScript (T058)', () => {
  it('설정을 window.__TOODAY_CONFIG__로 심는다', () => {
    expect(publicConfigScript({ bffUrl: 'https://api.example.com' })).toBe(
      'window.__TOODAY_CONFIG__={"bffUrl":"https://api.example.com"};',
    );
  });

  it('`<`를 이스케이프해 스크립트 종료 태그를 끼워 넣지 못하게 한다', () => {
    const script = publicConfigScript({ bffUrl: '</script><script>alert(1)</script>' });
    expect(script).not.toContain('<');
  });
});
