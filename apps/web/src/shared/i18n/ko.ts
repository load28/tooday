import { defineMessages, msg } from './message';
import type { MessageSchema } from './schema';

// 인자가 없는 문구는 문자열, 인자가 필요한 문구는 함수로 둔다.
// 구조와 함수 인자 계약은 schema.ts가 소유하고, 빌더가 키 누락/초과를 컴파일 에러로 잡는다.
export const ko = defineMessages<MessageSchema>()({
  common: {
    brand: 'TooDay',
    error: {
      unexpected: '문제가 발생했습니다. 잠시 후 다시 시도해 주세요.',
      syncFailed: '최신 내용을 불러오지 못했어요. 다시 연결하는 중이에요.',
    },
    duration: {
      minutes: ({ min }) => msg`${min}분`,
      hours: ({ hour }) => msg`${hour}시간`,
      hoursMinutes: ({ hour, min }) => msg`${hour}시간 ${min}분`,
    },
    status: {
      todo: '할 일',
      doing: '진행 중',
      done: '완료',
    },
    noProject: '프로젝트 없음',
    back: '뒤로',
    more: '더보기',
    loading: '로딩 중',
  },
  notFound: {
    code: '404',
    message: '페이지를 찾을 수 없습니다.',
  },
  nav: {
    label: '주요 메뉴',
    today: '오늘',
    projects: '프로젝트',
  },
  today: {
    title: '오늘',
    hero: {
      today: ({ date }) => msg`오늘 · ${date}`,
      remainingPrefix: '할 일',
      remainingCount: ({ count }) => msg`${count}개`,
      remainingSuffix: '남았어요',
    },
    section: {
      morning: '오전',
      afternoon: '오후',
      evening: '저녁',
    },
    empty: {
      title: '이 날에는 일정이 없어요',
      description: '새 태스크를 추가해 하루를 계획해 보세요',
    },
    notifications: '알림',
    addTask: '태스크 추가',
    toggleDone: '완료 토글',
  },
  projects: {
    title: '프로젝트',
    subtitle: '한 곳에서 모아보기',
    empty: '아직 프로젝트가 없어요',
    progress: ({ done, total }) => msg`${done}/${total} 완료`,
    addProject: '프로젝트 추가',
  },
  projectNew: {
    title: '새 프로젝트',
    nameLabel: '이름',
    namePlaceholder: '프로젝트 이름',
    colorLabel: '색상',
    color: {
      blue: '파랑',
      mint: '민트',
      violet: '보라',
      amber: '주황',
      pink: '핑크',
      gray: '회색',
    },
    create: '만들기',
    nameRequired: '이름을 입력해 주세요.',
  },
  projectDetail: {
    badge: '프로젝트',
    empty: '이 상태의 태스크가 없어요',
    addTask: '태스크 추가',
  },
  taskNew: {
    title: '새 태스크',
    titlePlaceholder: '무엇을 할까요?',
    project: '프로젝트',
    time: '시간',
    create: '만들기',
    selectProject: '프로젝트 선택',
    createProject: '새 프로젝트 만들기',
    titleRequired: '제목을 입력해 주세요.',
  },
  taskDetail: {
    title: '태스크',
    project: '프로젝트',
    date: '날짜',
    time: '시간',
    delete: '이 태스크 삭제',
    notFound: '태스크를 찾을 수 없어요',
    changeStatus: '상태 변경',
    changeProject: '프로젝트 변경',
    changeSchedule: '일정 변경',
  },
  schedule: {
    startLabel: '시작 시각',
    durationLabel: '기간',
    apply: '변경 적용',
  },
  auth: {
    name: {
      label: '이름',
      placeholder: '이름',
    },
    email: {
      label: '이메일',
      placeholder: 'you@example.com',
    },
    password: {
      label: '비밀번호',
    },
    login: {
      title: '로그인',
      subtitle: '이메일과 비밀번호를 입력해 주세요.',
      passwordPlaceholder: '비밀번호',
      submit: '로그인',
      noAccount: '아직 계정이 없나요?',
      signupLink: '가입하기',
      emailRequired: '이메일을 입력해 주세요.',
      passwordRequired: '비밀번호를 입력해 주세요.',
      invalidCredentials: '이메일 또는 비밀번호가 올바르지 않습니다.',
    },
    signup: {
      title: '회원가입',
      subtitle: '이름, 이메일, 비밀번호를 입력해 주세요.',
      passwordPlaceholder: '8자 이상',
      submit: '가입하기',
      hasAccount: '이미 계정이 있나요?',
      loginLink: '로그인',
      nameRequired: '이름을 입력해 주세요.',
      emailInvalid: '올바른 이메일을 입력해 주세요.',
      emailTaken: '이미 가입된 이메일입니다.',
      passwordTooShort: ({ min }) => msg`비밀번호는 ${min}자 이상 입력해 주세요.`,
    },
  },
  settings: {
    open: '설정',
    title: '설정',
    account: {
      label: '계정',
    },
    logout: {
      action: '로그아웃',
      confirmTitle: '로그아웃할까요?',
      confirmDescription: '다시 로그인하려면 이메일과 비밀번호가 필요해요.',
      confirm: '로그아웃',
      cancel: '취소',
      error: '로그아웃에 실패했어요. 잠시 후 다시 시도해 주세요.',
    },
  },
  insights: {
    title: '인사이트',
    period: {
      label: '분석 기간',
      day7: '7일',
      day28: '28일',
    },
    error: {
      title: '인사이트를 불러오지 못했어요',
      retry: '다시 시도',
    },
    summary: {
      label: '완료율',
      rate: ({ rate }) => msg`${rate}%`,
      rateEmpty: '—',
      range: ({ days }) => msg`최근 ${days}일 · 오늘 제외`,
      deltaUp: ({ delta }) => msg`직전 기간보다 ▲ ${delta}%p`,
      deltaDown: ({ delta }) => msg`직전 기간보다 ▼ ${delta}%p`,
      deltaFlat: '직전 기간과 같아요',
      deltaNone: '직전 기간과 비교하기엔 데이터가 적어요',
      counts: ({ planned, done, time }) => msg`계획 ${planned}개 · 완료 ${done}개 · 완료 시간 ${time}`,
    },
    diagnosis: {
      title: '진단',
      kind: {
        overdue: {
          title: ({ count }) => msg`지난 일정 ${count}개가 끝나지 않았어요`,
          action: '아래 목록에서 오늘로 옮기거나 완료 처리하세요',
        },
        overload: {
          title: ({ hours, rate }) => msg`하루 ${hours}시간 넘게 잡은 날은 완료율이 ${rate}%로 떨어져요`,
          action: ({ hours }) => msg`하루 계획을 ${hours}시간 이하로 줄여보세요`,
          detail: ({ hours, days, rate }) => msg`하루 ${hours}시간을 넘긴 ${days}일 · 나머지 날 완료율 ${rate}%`,
        },
        weakTime: {
          title: ({ bucket, rate }) => msg`${bucket} 일정 완료율이 ${rate}%예요`,
          action: ({ bestBucket }) => msg`중요한 일은 완료율이 가장 높은 시간대(${bestBucket})로 옮겨보세요`,
          actionFallback: '중요한 일은 완료율이 더 높은 시간대로 옮겨보세요',
          detail: ({ rate }) => msg`전체 완료율 ${rate}%`,
        },
        weakWeekday: {
          title: ({ weekday, rate }) => msg`${weekday} 완료율이 ${rate}%예요`,
          action: '그날은 일정을 가볍게 잡아보세요',
          detail: ({ rate }) => msg`전체 완료율 ${rate}%`,
        },
        longTask: {
          title: ({ minutes, rate }) => msg`${minutes}분 이상 일정은 완료율이 ${rate}%예요`,
          action: '60분 이하로 쪼개보세요',
          detail: ({ minutes, rate }) => msg`${minutes}분 미만 일정 완료율 ${rate}%`,
        },
        stalledProject: {
          title: ({ name, rate }) => msg`'${name}' 진행이 멈춰 있어요(${rate}%)`,
          action: '다음 할 일 하나만 오늘에 넣어보세요',
        },
        improving: {
          title: ({ delta }) => msg`지난 기간보다 완료율이 ${delta}%p 올랐어요`,
          action: '지금 패턴을 유지하세요',
        },
        declining: {
          title: ({ delta }) => msg`지난 기간보다 완료율이 ${delta}%p 떨어졌어요`,
          action: '위 진단부터 확인해 보세요',
        },
      },
      none: {
        title: '특별한 문제 패턴이 없어요',
        description: '지금 계획 방식을 그대로 이어가 보세요',
      },
    },
    insufficient: {
      title: '일정이 10개 이상 쌓이면 패턴을 분석해 드려요',
      description: ({ days, count }) => msg`최근 ${days}일 동안 일정이 ${count}개예요`,
    },
    overdue: {
      title: '밀린 일',
      count: ({ count }) => msg`${count}개`,
      more: ({ count }) => msg`외 ${count}개`,
      empty: '밀린 일이 없어요',
      date: ({ date }) => msg`원래 일정 ${date}`,
      moveToToday: '오늘로',
      moveToTodayLabel: ({ title }) => msg`${title} 오늘로 옮기기`,
      completeLabel: ({ title }) => msg`${title} 완료 처리`,
    },
    charts: {
      title: '근거',
      rate: ({ rate }) => msg`${rate}%`,
      rateEmpty: '—',
      counts: ({ done, planned }) => msg`${done}/${planned}`,
      daily: {
        title: '일별 완료',
        planned: '계획',
        done: '완료',
        barLabel: ({ date, planned, done }) => msg`${date} 계획 ${planned}개 중 ${done}개 완료`,
      },
      timeBucket: { title: '시간대별 완료율' },
      weekday: { title: '요일별 완료율' },
      project: { title: '프로젝트별 완료율' },
      barLabel: ({ label, rate, done, planned }) => msg`${label} 완료율 ${rate}%, ${planned}개 중 ${done}개 완료`,
      barLabelEmpty: ({ label }) => msg`${label} 일정 없음`,
    },
    timeBucket: {
      dawn: '새벽',
      morning: '오전',
      afternoon: '오후',
      evening: '저녁',
    },
    weekday: {
      short: { mon: '월', tue: '화', wed: '수', thu: '목', fri: '금', sat: '토', sun: '일' },
      long: { mon: '월요일', tue: '화요일', wed: '수요일', thu: '목요일', fri: '금요일', sat: '토요일', sun: '일요일' },
    },
  },
});
