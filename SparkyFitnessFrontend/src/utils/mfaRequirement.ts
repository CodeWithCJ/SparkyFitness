/**
 * Raised by apiCall when the server answers 403 MFA_ENROLLMENT_REQUIRED
 * ("Enforce MFA for all users" is on and the signed-in person has no second
 * factor yet). MfaRequirementGate listens and shows the setup page.
 */
export const MFA_ENROLLMENT_REQUIRED_EVENT = 'sparky:mfa-enrollment-required';

export const notifyMfaEnrollmentRequired = (): void => {
  window.dispatchEvent(new Event(MFA_ENROLLMENT_REQUIRED_EVENT));
};
