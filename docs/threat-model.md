# Threat model

What could go wrong with panga itself, and what we do about it.

## What we protect

- The keys that customers save so panga can test their APIs.
- What panga finds: a list of weak spots is useful to an attacker.
- Accounts, passwords and two-factor secrets.
- Everyone else: panga must not become a tool for attacking others.

## Threats

| What could happen                                                     | What we do                                                                                                                                                                                |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Someone scans an API that isn't theirs                                | A host must show a secret code first, and scheduled scans check it again each time                                                                                                        |
| Someone makes panga call private addresses, such as `169.254.169.254` | We look up the address ourselves, allow only public ones, connect to exactly that one, and never follow redirects                                                                         |
| Panga overloads an API                                                | `GET` only, 2 requests per second, 200 endpoints, one scan at a time per API                                                                                                              |
| A customer sends a huge or very slow response                         | We stop at 1 MB, and after a time limit                                                                                                                                                   |
| The database is stolen                                                | Saved API keys and two-factor secrets are encrypted, with keys that aren't in the database. Passwords are hashed with scrypt. Invitation and confirmation tokens are only saved as hashes |
| Private data from a scan leaks through panga                          | Responses are never saved. Evidence hides the private part, and alert emails leave it out                                                                                                 |
| Someone guesses passwords                                             | Limits per account and address, the same answer for unknown emails, and optional two-factor login                                                                                         |
| A refresh token is stolen                                             | Each works once. Using one twice logs out that device                                                                                                                                     |
| Someone reads another team's data                                     | Every request checks the user's role in that workspace, and answers 404 to strangers                                                                                                      |
| Panga is used to send spam                                            | Emails must be confirmed, and there are daily limits on invitations and confirmations                                                                                                     |
| A report runs code when it's opened                                   | CSV cells can't start a formula, and HTML text is escaped                                                                                                                                 |
| The deploy key is stolen                                              | There is none. GitHub gets short-lived access, only for the main branch of this repository                                                                                                |

## Known limits

- Request limits are counted in memory, so they start again when the API restarts.
- An access token keeps working for up to 15 minutes after logging out.
- Whoever controls the AWS account can read all secrets.
- Panga checks for common mistakes. It doesn't replace a security review.
