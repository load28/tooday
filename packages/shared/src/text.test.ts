import { describe, expect, it } from 'bun:test';
import * as v from 'valibot';
import {
  createProjectRequestSchema,
  createTaskRequestSchema,
  loginRequestSchema,
  signupRequestSchema,
  updateTaskRequestSchema,
} from './index';

interface TextPlace {
  name: string;
  schema: v.GenericSchema;
  input: (text: string) => object;
}

const TASK = { projectId: null, date: '2026-01-01', startAt: '09:00', durationMin: 30 };
const SIGNUP = { email: 'a@tooday.app', password: 'tooday-pass-123', name: '이름' };

const FREE_TEXT_PLACES: TextPlace[] = [
  { name: '태스크 생성의 제목', schema: createTaskRequestSchema, input: (title) => ({ ...TASK, title }) },
  {
    name: '태스크 수정의 제목',
    schema: updateTaskRequestSchema,
    input: (title) => ({ id: '3f1d8c2e-6b4a-4e8f-9a1b-2c3d4e5f6a7b', patch: { title } }),
  },
  { name: '프로젝트 생성의 이름', schema: createProjectRequestSchema, input: (name) => ({ name, color: 'blue' }) },
  { name: '가입의 이름', schema: signupRequestSchema, input: (name) => ({ ...SIGNUP, name }) },
  { name: '로그인의 이메일', schema: loginRequestSchema, input: (email) => ({ email, password: SIGNUP.password }) },
];

const STORED_TEXT_PLACES: TextPlace[] = [
  ...FREE_TEXT_PLACES,
  { name: '가입의 이메일', schema: signupRequestSchema, input: (email) => ({ ...SIGNUP, email }) },
];

describe('저장하거나 찾는 글자 (T247)', () => {
  it.each(STORED_TEXT_PLACES)('$name: U+0000이 있으면 입력을 싣지 않은 문구 하나로 거부한다', ({ schema, input }) => {
    for (const text of ['secret\u0000input', '\u0000', ' \u0000 ', 'a@tooday.app\u0000', `${'x'.repeat(300)}\u0000`]) {
      const messages = v.safeParse(schema, input(text)).issues?.map((issue) => issue.message);
      expect({ text, messages }).toEqual({ text, messages: ['저장할 수 없는 글자(U+0000)가 들어 있습니다'] });
    }
  });

  it.each(FREE_TEXT_PLACES)('$name: 다른 제어 문자, 이모지, 글자 그대로의 \\u0000은 그대로 받는다', ({ schema, input }) => {
    const text = '줄\n바꿈\t탭 \u0001 😀 \\u0000';
    expect(v.parse(schema, input(text))).toEqual(input(text));
  });
});
