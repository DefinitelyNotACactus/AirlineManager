export default {
  extends: ['@commitlint/config-conventional'],
  rules: {
    'type-enum': [2, 'always', ['feat', 'fix', 'chore', 'ci', 'docs']],
    'header-max-length': [2, 'always', 128],
    'subject-case': [0],
  },
};
