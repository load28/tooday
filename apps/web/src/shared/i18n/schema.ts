import type { Msg } from './message';

// 문구의 단일 계약: 구조(키)와 각 문구가 요구하는 함수 인자를 여기서 한 번만 선언한다.
// 모든 locale 사전은 defineMessages<MessageSchema>()로 이 스키마에서 빌드된다.
export interface MessageSchema {
  common: {
    brand: Msg;
    error: {
      unexpected: Msg;
      syncFailed: Msg;
      /** T052 v1.2: 프로젝트·작업 쿼터 초과(422, QUOTA_EXCEEDED) */
      quotaExceeded: Msg;
    };
    duration: {
      minutes: Msg<'min'>;
      hours: Msg<'hour'>;
      hoursMinutes: Msg<'hour' | 'min'>;
    };
    status: {
      todo: Msg;
      doing: Msg;
      done: Msg;
    };
    noProject: Msg;
    back: Msg;
    more: Msg;
    loading: Msg;
  };
  notFound: {
    code: Msg;
    message: Msg;
  };
  nav: {
    label: Msg;
    today: Msg;
    projects: Msg;
    insights: Msg;
  };
  today: {
    title: Msg;
    hero: {
      // '오늘 · 5월 3일 토요일' — 오늘이 아닌 날은 date만 그대로 보여준다
      today: Msg<'date'>;
      // 카운트만 색을 달리 입히므로 문장을 세 조각으로 나눠 선언한다
      remainingPrefix: Msg;
      remainingCount: Msg<'count'>;
      remainingSuffix: Msg;
    };
    section: {
      morning: Msg;
      afternoon: Msg;
      evening: Msg;
    };
    empty: {
      title: Msg;
      description: Msg;
    };
    notifications: Msg;
    addTask: Msg;
    toggleDone: Msg;
  };
  projects: {
    title: Msg;
    subtitle: Msg;
    empty: Msg;
    // '3/8 완료' — 완료·전체 태스크 수
    progress: Msg<'done' | 'total'>;
    addProject: Msg;
  };
  projectNew: {
    title: Msg;
    nameLabel: Msg;
    namePlaceholder: Msg;
    colorLabel: Msg;
    // 색상 칩의 접근성 라벨 — 키는 프로젝트 색 계약(PROJECT_COLORS)과 1:1
    color: {
      blue: Msg;
      mint: Msg;
      violet: Msg;
      amber: Msg;
      pink: Msg;
      gray: Msg;
    };
    create: Msg;
    nameRequired: Msg;
    nameTooLong: Msg<'max'>;
  };
  projectDetail: {
    badge: Msg;
    empty: Msg;
    addTask: Msg;
  };
  taskNew: {
    title: Msg;
    titlePlaceholder: Msg;
    project: Msg;
    time: Msg;
    create: Msg;
    selectProject: Msg;
    createProject: Msg;
    titleRequired: Msg;
    titleTooLong: Msg<'max'>;
  };
  taskDetail: {
    title: Msg;
    project: Msg;
    date: Msg;
    time: Msg;
    delete: Msg;
    notFound: Msg;
    changeStatus: Msg;
    changeProject: Msg;
    changeSchedule: Msg;
  };
  schedule: {
    startLabel: Msg;
    durationLabel: Msg;
    apply: Msg;
  };
  auth: {
    name: {
      label: Msg;
      placeholder: Msg;
      tooLong: Msg<'max'>;
    };
    email: {
      label: Msg;
      placeholder: Msg;
      tooLong: Msg<'max'>;
    };
    password: {
      label: Msg;
      tooLong: Msg<'max'>;
    };
    /** T051-A: 로그인·가입 429 */
    rateLimited: Msg;
    /** T052 C: 로그인·가입 503(서버 혼잡) */
    serverBusy: Msg;
    /** T052 C: 가입 시 너무 흔한 비밀번호(422, PASSWORD_TOO_COMMON). 정책은 A가 구현. */
    passwordTooCommon: Msg;
    login: {
      title: Msg;
      subtitle: Msg;
      passwordPlaceholder: Msg;
      submit: Msg;
      noAccount: Msg;
      signupLink: Msg;
      emailRequired: Msg;
      passwordRequired: Msg;
      invalidCredentials: Msg;
    };
    signup: {
      title: Msg;
      subtitle: Msg;
      passwordPlaceholder: Msg<'min'>;
      submit: Msg;
      hasAccount: Msg;
      loginLink: Msg;
      nameRequired: Msg;
      emailInvalid: Msg;
      emailTaken: Msg;
      passwordTooShort: Msg<'min'>;
    };
  };
  settings: {
    open: Msg;
    title: Msg;
    account: {
      label: Msg;
    };
    logout: {
      action: Msg;
      confirmTitle: Msg;
      confirmDescription: Msg;
      confirm: Msg;
      cancel: Msg;
      error: Msg;
    };
    // 계정 보호 (T051 D)
    security: {
      label: Msg;
      currentPassword: Msg;
      newPassword: Msg;
      cancel: Msg;
      error: {
        invalidPassword: Msg;
        rateLimited: Msg;
        passwordUnchanged: Msg;
        /** T052 C: 503(서버 혼잡) */
        serverBusy: Msg;
        /** T052 v1.2: 너무 흔한 비밀번호(422). PASSWORD_UNCHANGED와 appCode로 구분 */
        passwordTooCommon: Msg;
        unexpected: Msg;
      };
      changePassword: {
        action: Msg;
        title: Msg;
        description: Msg;
        submit: Msg;
        currentRequired: Msg;
        newTooShort: Msg<'min'>;
        newTooLong: Msg<'max'>;
        done: Msg;
      };
      logoutAll: {
        action: Msg;
        confirmTitle: Msg;
        confirmDescription: Msg;
        confirm: Msg;
      };
      deleteAccount: {
        action: Msg;
        warningTitle: Msg;
        warningDescription: Msg;
        continue: Msg;
        confirmTitle: Msg;
        confirmDescription: Msg;
        passwordRequired: Msg;
        confirm: Msg;
      };
    };
  };
  // 인사이트(패턴 분석) 화면 — 진단 문구는 서버가 kind + params만 주고 여기서 조립한다.
  // 퍼센트 인자는 호출부가 정수로 반올림해 넘긴다.
  insights: {
    title: Msg;
    period: {
      label: Msg;
      day7: Msg;
      day28: Msg;
    };
    error: {
      title: Msg;
      retry: Msg;
    };
    summary: {
      label: Msg;
      rate: Msg<'rate'>;
      rateEmpty: Msg;
      range: Msg<'days'>;
      deltaUp: Msg<'delta'>;
      deltaDown: Msg<'delta'>;
      deltaFlat: Msg;
      deltaNone: Msg;
      counts: Msg<'planned' | 'done' | 'time'>;
    };
    diagnosis: {
      title: Msg;
      kind: {
        overdue: { title: Msg<'count'>; action: Msg };
        overload: { title: Msg<'hours' | 'rate'>; action: Msg<'hours'>; detail: Msg<'hours' | 'days' | 'rate'> };
        // bestBucket을 모르면 actionFallback을 쓴다
        weakTime: { title: Msg<'bucket' | 'rate'>; action: Msg<'bestBucket'>; actionFallback: Msg; detail: Msg<'rate'> };
        weakWeekday: { title: Msg<'weekday' | 'rate'>; action: Msg; detail: Msg<'rate'> };
        longTask: { title: Msg<'minutes' | 'rate'>; action: Msg; detail: Msg<'minutes' | 'rate'> };
        stalledProject: { title: Msg<'name' | 'rate'>; action: Msg };
        improving: { title: Msg<'delta'>; action: Msg };
        declining: { title: Msg<'delta'>; action: Msg };
      };
      none: { title: Msg; description: Msg };
    };
    insufficient: {
      title: Msg;
      description: Msg<'days' | 'count'>;
    };
    overdue: {
      title: Msg;
      count: Msg<'count'>;
      more: Msg<'count'>;
      empty: Msg;
      date: Msg<'date'>;
      moveToToday: Msg;
      moveToTodayLabel: Msg<'title'>;
      complete: Msg;
    };
    charts: {
      title: Msg;
      rate: Msg<'rate'>;
      rateEmpty: Msg;
      counts: Msg<'done' | 'planned'>;
      daily: {
        title: Msg;
        planned: Msg;
        done: Msg;
        barLabel: Msg<'date' | 'planned' | 'done'>;
      };
      timeBucket: { title: Msg };
      weekday: { title: Msg };
      project: { title: Msg };
      barLabel: Msg<'label' | 'rate' | 'done' | 'planned'>;
      barLabelEmpty: Msg<'label'>;
    };
    timeBucket: {
      dawn: Msg;
      morning: Msg;
      afternoon: Msg;
      evening: Msg;
    };
    // 0=월 … 6=일 (계약의 weekday 순서)
    weekday: {
      short: { mon: Msg; tue: Msg; wed: Msg; thu: Msg; fri: Msg; sat: Msg; sun: Msg };
      long: { mon: Msg; tue: Msg; wed: Msg; thu: Msg; fri: Msg; sat: Msg; sun: Msg };
    };
  };
}
