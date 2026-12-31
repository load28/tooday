Math.random = () => 0.5;

new Intl.DateTimeFormat('ko', { month: 'long', day: 'numeric', weekday: 'long' }).format();
