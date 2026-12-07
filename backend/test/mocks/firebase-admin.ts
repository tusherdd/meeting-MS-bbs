/**
 * v1.26: every test (unit + e2e) loads THIS file instead of firebase-admin (moduleNameMapper in
 * package.json "jest" and test/jest-e2e.json), so no test can reach Firebase. Specs set the
 * behaviour they need with mockReturnValue / mockImplementation.
 */
export const cert = jest.fn((account: unknown) => account);
export const initializeApp = jest.fn(() => ({ name: 'bbs-push-mock' }));
export const deleteApp = jest.fn(() => Promise.resolve());
export const sendEachForMulticast = jest.fn();
export const getMessaging = jest.fn(() => ({ sendEachForMulticast }));
