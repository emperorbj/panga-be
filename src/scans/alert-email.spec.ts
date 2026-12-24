import { writeAlertEmail } from './alert-email.js';

describe('writeAlertEmail', () => {
  const finding = {
    severity: 'CRITICAL',
    title: 'Works without a login',
    method: 'GET',
    path: '/users',
    advice: 'Check the login.',
    evidence: 'a***@example.com',
  } as const;

  it('says what is wrong and where, but not the evidence', () => {
    const { subject, text } = writeAlertEmail('Shop API', [finding]);

    expect(subject).toBe('1 serious problem found in Shop API');
    expect(text).toContain(
      'CRITICAL: Works without a login\nGET /users\nCheck the login.',
    );
    expect(text).not.toContain('a***@example.com');
  });

  it('names the whole API instead of *', () => {
    const { text } = writeAlertEmail('Shop API', [{ ...finding, path: '*' }]);

    expect(text).toContain('The whole API');
    expect(text).not.toContain('*');
  });

  it('lists at most 20', () => {
    const { subject, text } = writeAlertEmail(
      'Shop API',
      Array.from({ length: 23 }, () => finding),
    );

    expect(subject).toBe('23 serious problems found in Shop API');
    expect(text.match(/GET \/users/g)).toHaveLength(20);
    expect(text).toContain('And 3 more.');
  });
});
