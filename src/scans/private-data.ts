type Kind =
  'secret' | 'password' | 'token' | 'stackTrace' | 'databaseError' | 'personal';

interface Match {
  count: number;
  /** Safe to save: the value is hidden. */
  example: string;
}

export type PrivateData = Partial<Record<Kind, Match>>;

const hideAll = () => '***';
const keepStart = (value: string) => `${value.slice(0, 4)}***`;
const hideEmail = (value: string) =>
  `${value[0]}***${value.slice(value.indexOf('@'))}`;
const hideDatabaseError = () => 'a database error';
const hidePhone = (value: string) => `***${value.slice(-2)}`;

// Every repeat has a limit, so a hostile response can't keep us busy.
const PATTERNS: [Kind, RegExp, (value: string) => string][] = [
  ['secret', /-----BEGIN [A-Z ]{0,30}PRIVATE KEY-----/g, hideAll],
  // AWS. Signed links contain a key id on purpose, so those don't count.
  ['secret', /(?<!X-Amz-Credential=)\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, keepStart],
  // GitHub, then Stripe.
  ['secret', /\b(?:gh[pousr]|github_pat)_\w{36,255}\b/g, keepStart],
  ['secret', /\b[rs]k_(?:live|test)_[A-Za-z0-9]{16,255}\b/g, keepStart],
  // bcrypt, then Argon2.
  ['password', /\$2[aby]\$\d\d\$[./A-Za-z0-9]{53}/g, hideAll],
  ['password', /\$argon2(?:id|i|d)\$/g, hideAll],
  [
    'token',
    /\beyJ[\w-]{10,500}\.eyJ[\w-]{10,4000}\.[\w-]{10,1000}/g,
    keepStart,
  ],
  // Node.js, Java, then Python.
  ['stackTrace', /\n {2,8}at [^\n]{1,300}:\d{1,7}:\d{1,7}/g, hideAll],
  [
    'stackTrace',
    /\n\s{1,8}at [\w.$<>]{1,200}\(\w{1,100}\.java:\d+\)/g,
    hideAll,
  ],
  ['stackTrace', /Traceback \(most recent call last\)/g, hideAll],
  // PostgreSQL, MySQL, SQLite, SQL Server, Oracle, then Prisma.
  [
    'databaseError',
    /syntax error at or near "|\brelation "[^"\n]{1,100}" does not exist|violates unique constraint "/g,
    hideDatabaseError,
  ],
  [
    'databaseError',
    /You have an error in your SQL syntax|\bSQLITE_(?:ERROR|CONSTRAINT)|Unclosed quotation mark after the character string|\bORA-\d{5}\b/g,
    hideDatabaseError,
  ],
  ['databaseError', /Invalid `prisma\.\w{1,100}\./g, hideDatabaseError],
  [
    'personal',
    /\b[\w.+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){1,4}\b/g,
    hideEmail,
  ],
];

const PASSWORD_FIELD =
  /^(?:(?:hashed|encrypted)[_-]?)?(?:password|passwd|pwd)(?:[_-]?(?:hash|digest))?$/i;
const PHONE_FIELD = /phone|mobile/i;
const PHONE = /^\+?[\d\s().-]{7,20}$/;
// Other names may be data themselves, such as { "ada@shop.com": ... }.
const PLAIN_NAME = /^[a-z_-]{1,30}$/i;

function parse(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return body; // a web page or plain text
  }
}

/** Finds private data in a response. Never returns the data itself. */
export function findPrivateData(body: string): PrivateData {
  const found: PrivateData = {};
  const add = (kind: Kind, hidden: string, location: string) => {
    const example = location ? `${hidden} in ${location}` : hidden;
    found[kind] ??= { count: 0, example };
    found[kind].count++;
  };

  // A list instead of recursion, so deep JSON can't overflow the stack.
  const todo = [{ value: parse(body), field: '', location: '' }];
  for (const { value, field, location } of todo) {
    if (value !== null && typeof value === 'object') {
      const isList = Array.isArray(value);
      for (const [key, child] of Object.entries(value)) {
        const isPlain = PLAIN_NAME.test(key);
        if (!isList && !isPlain) {
          todo.push({ value: key, field: '', location });
        }
        const step = isList ? '[]' : `${location && '.'}${isPlain ? key : '*'}`;
        todo.push({
          value: child,
          field: isList ? field : key,
          location: location.length < 100 ? location + step : location,
        });
      }
      continue;
    }

    const text = typeof value === 'number' ? String(value) : value;
    if (typeof text !== 'string') {
      continue;
    }
    if (PASSWORD_FIELD.test(field) && /[^*\s]/.test(text)) {
      add('password', '***', location);
      continue;
    }
    if (PHONE_FIELD.test(field) && PHONE.test(text)) {
      add('personal', hidePhone(text), location);
    }
    for (const [kind, pattern, hide] of PATTERNS) {
      for (const [match] of text.matchAll(pattern)) {
        add(kind, hide(match), location);
      }
    }
  }
  return found;
}
