/**
 * What the officer asks to change (SPEC.md §6.2). Since v1.26 part C only DESIGNATION is accepted;
 * LOGIN_EMAIL remains for the history of older requests.
 */
export enum ChangeRequestType {
  LOGIN_EMAIL = 'LOGIN_EMAIL',
  DESIGNATION = 'DESIGNATION',
}
