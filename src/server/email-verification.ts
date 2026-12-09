/** Email verification is intentionally not an authentication requirement. */
export function emailVerificationAllowsSignIn(_input: {
  emailVerified: boolean;
}): true {
  void _input;
  return true;
}
