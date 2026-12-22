/** Reasons a sign-in can fail other than wrong credentials; shared by the server and the login page. */
export const LOGIN_ERRORS = {
  tooManyAttempts: 'TooManyAttempts',
  unavailable: 'SignInUnavailable',
} as const;
