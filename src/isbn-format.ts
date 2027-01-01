#!/usr/bin/env node
import isbn3 from 'isbn3';
import path from 'path';
import meow from 'meow';
import nodeFetch, { RequestInit } from 'node-fetch';

/** HTTP wrapper — exported so tests can stub it. */
export const http = {
  fetch: (url: string, init?: RequestInit) => nodeFetch(url, init)
};
// TypeScript Interfaces
interface IndustryIdentifier {
  type: 'ISBN_10' | 'ISBN_13' | 'ISSN' | string;
  identifier: string;
}

interface BookMetadata {
  title: string;
  subtitle?: string;
  authors: string[];
  publishedDate: string;
  publisher: string;
  description?: string | null;
  industryIdentifiers: IndustryIdentifier[];
  pageCount?: number | null;
  printType?: string;
  categories?: string[];
  language?: string;
  imageLinks?: {
    smallThumbnail?: string;
    thumbnail?: string;
  };
  previewLink?: string;
  infoLink?: string;
}

interface RequestOptions {
  timeout?: number;
  url?: string;
  headers?: Record<string, string>;
}

type ProviderCallback = (err: Error | null, book: BookMetadata | null) => void;

interface ISBN3Result {
  isbn10?: string;
  isbn13?: string;
}

interface FormatOptions {
  flags: {
    format: string;
    provider?: string;
    sanitize: boolean;
    quiet: boolean;
    help?: boolean;
    version?: boolean;
  };
}

interface MeowOptions extends FormatOptions {
  input: string[];
  showHelp: () => void;
}

const defaultOptions: Partial<RequestOptions> = {
  timeout: 5000
};

const GOOGLE_BOOKS_API_BASE = 'https://www.googleapis.com';
const GOOGLE_BOOKS_API_BOOK = '/books/v1/volumes';

const OPENLIBRARY_API_BASE = 'https://openlibrary.org';
const OPENLIBRARY_API_BOOK = '/api/books';

const ISBNLAB_API_BASE = 'https://www.isbnlab.com';
const ISBNLAB_API_BOOK = '/api/book/isbn';

const ISBNDB_API_BASE = 'https://api2.isbndb.com';
const ISBNDB_API_BOOK = '/book';

const PROVIDER_NAMES = {
  GOOGLE: 'google',
  OPENLIBRARY: 'openlibrary',
  ISBNLAB: 'isbnlab',
  ISBNDB: 'isbndb'
}

const BASE_DEFAULT_PROVIDERS = [
  PROVIDER_NAMES.GOOGLE,
  PROVIDER_NAMES.OPENLIBRARY
]

export const PROVIDER_RESOLVERS = {
  [PROVIDER_NAMES.GOOGLE]: _resolveGoogle,
  [PROVIDER_NAMES.OPENLIBRARY]: _resolveOpenLibrary,
  [PROVIDER_NAMES.ISBNLAB]: _resolveIsbnLab,
  [PROVIDER_NAMES.ISBNDB]: _resolveIsbndb
}

const SUPPORTED_PROVIDERS = Object.keys(PROVIDER_RESOLVERS);

function _defaultProviders(): string[] {
  const providers: string[] = [];
  if (process.env.ISBNDB_API_KEY) providers.push(PROVIDER_NAMES.ISBNDB);
  if (process.env.ISBNLAB_API_KEY) providers.push(PROVIDER_NAMES.ISBNLAB);
  return providers.concat(BASE_DEFAULT_PROVIDERS);
}

function _resolveGoogle(isbn: string, options?: RequestOptions): Promise<BookMetadata> {
  const requestOptions = Object.assign({}, defaultOptions, options, {
    url: `${GOOGLE_BOOKS_API_BASE + GOOGLE_BOOKS_API_BOOK}?q=isbn:${isbn}&key=${process.env.GOOGLE_BOOKS_API_KEY || ''}`
  });

  return http.fetch(requestOptions.url!, {
    headers: requestOptions.headers,
    signal: AbortSignal.timeout(requestOptions.timeout ?? defaultOptions.timeout!),
  }).then(response => {
    if (!response.ok) {
      throw new Error(`wrong response code: ${response.status}`);
    }
    return response.json() as Promise<any>;
  }).then(data => {
    const books = data;

    if (!books.totalItems) {
      throw new Error(`no books found with isbn: ${isbn}`);
    }

    // In very rare circumstances books.items[0] is undefined (see #2)
    if (!books.items || books.items.length === 0) {
      throw new Error(`no volume info found for book with isbn: ${isbn}`);
    }

    const book = books.items[0].volumeInfo;
    return book;
  });
}

function _resolveOpenLibrary(isbn: string, options?: RequestOptions): Promise<BookMetadata> {

  const standardize = function standardize(book: any): BookMetadata {
    const standardBook: BookMetadata = {
      'title': book.details.title,
      'publishedDate': book.details.publish_date,
      'authors': [],
      'description': book.details.subtitle,
      'industryIdentifiers': [],
      'pageCount': book.details.number_of_pages,
      'printType': 'BOOK',
      'categories': [],
      'imageLinks': {
        'smallThumbnail': book.thumbnail_url,
        'thumbnail': book.thumbnail_url
      },
      'previewLink': book.preview_url,
      'infoLink': book.info_url,
      'publisher': book.details.publishers ? book.details.publishers[0] : ''
    };

    if (book.details.authors) {
      book.details.authors.forEach(({name}: {name: string}) => {
        standardBook.authors.push(name);
      });
    }

    if (book.details.languages) {
      book.details.languages.forEach(({key}: {key: string}) => {
        switch (key) {
          case '/languages/eng':
            standardBook.language = 'en';
            break;
          case '/languages/spa':
            standardBook.language = 'es';
            break;
          case '/languages/fre':
            standardBook.language = 'fr';
            break;
          default:
            standardBook.language = key.replace('/languages/', '');
            break;
        }
      });
    } else {
      standardBook.language = 'unknown';
    }

    return standardBook;
  };

  const requestOptions = Object.assign({}, defaultOptions, options, {
    url: `${OPENLIBRARY_API_BASE + OPENLIBRARY_API_BOOK}?bibkeys=ISBN:${isbn}&format=json&jscmd=details`
  });

  return http.fetch(requestOptions.url!, {
    headers: requestOptions.headers,
    signal: AbortSignal.timeout(requestOptions.timeout ?? defaultOptions.timeout!),
  }).then(response => {
    if (!response.ok) {
      throw new Error(`wrong response code: ${response.status}`);
    }
    return response.json() as Promise<any>;
  }).then(data => {
    const books = data;
    const book = books[`ISBN:${isbn}`];

    if (!book) {
      throw new Error(`no books found with isbn: ${isbn}`);
    }

    return standardize(book);
  });
}

function _standardizeIsbnLab(book: any): BookMetadata {
  const names = (items: any): string[] => Array.isArray(items)
    ? items.map(item => item?.name).filter((name): name is string => typeof name === 'string' && name.length > 0)
    : [];

  const authors = names(book.authors);
  const publishers = names(book.publishers);
  const imprints = names(book.imprint);
  const genres = names(book.genres);
  const subjects = names(book.subjects);
  const cover = Array.isArray(book.covers) ? book.covers[0] : undefined;

  const industryIdentifiers: IndustryIdentifier[] = [];
  if (book.isbn10) {
    industryIdentifiers.push({ type: 'ISBN_10', identifier: book.isbn10 });
  }
  if (book.isbn13) {
    industryIdentifiers.push({ type: 'ISBN_13', identifier: book.isbn13 });
  }

  return {
    title: book.title || '',
    subtitle: book.subtitle || undefined,
    authors,
    publishedDate: book.publishDate || '',
    publisher: publishers[0] || imprints[0] || '',
    description: book.description ?? null,
    industryIdentifiers,
    pageCount: book.numberOfPages ?? null,
    printType: 'BOOK',
    categories: genres.length ? genres : subjects,
    language: book.languageCode || 'unknown',
    imageLinks: cover ? { smallThumbnail: cover, thumbnail: cover } : undefined,
    infoLink: book.link || undefined
  };
}

function _resolveIsbnLab(isbn: string, options?: RequestOptions): Promise<BookMetadata> {
  const apiKey = process.env.ISBNLAB_API_KEY;
  if (!apiKey) {
    return Promise.reject(new Error('ISBNLAB_API_KEY environment variable is not set'));
  }

  const requestOptions = Object.assign({}, defaultOptions, options, {
    url: `${ISBNLAB_API_BASE + ISBNLAB_API_BOOK}/${encodeURIComponent(isbn)}`
  });

  return http.fetch(requestOptions.url!, {
    headers: Object.assign({
      'Authorization': `Bearer ${apiKey}`,
      'Accept': 'application/ld+json'
    }, requestOptions.headers),
    signal: AbortSignal.timeout(requestOptions.timeout ?? defaultOptions.timeout!),
  }).then(response => {
    _logQuota(PROVIDER_NAMES.ISBNLAB, response.headers);
    if (!response.ok) {
      return response.json()
        .catch(() => null)
        .then((problem: any) => {
          const detail = problem && typeof problem.detail === 'string' ? `: ${problem.detail}` : '';
          throw new Error(`wrong response code: ${response.status}${detail}`);
        });
    }
    return response.json() as Promise<any>;
  }).then(data => _standardizeIsbnLab(data));
}

const LANGUAGE_CODES: Record<string, string> = {
  afr: 'af', amh: 'am', ara: 'ar', ben: 'bn', ces: 'cs', chi: 'zh', cze: 'cs',
  dan: 'da', deu: 'de', dut: 'nl', ell: 'el', eng: 'en', epo: 'eo', fas: 'fa',
  fin: 'fi', fra: 'fr', fre: 'fr', ger: 'de', gre: 'el', guj: 'gu', heb: 'he',
  hin: 'hi', hun: 'hu', ind: 'id', ita: 'it', jpn: 'ja', kan: 'kn', khm: 'km',
  kor: 'ko', lao: 'lo', lat: 'la', mal: 'ml', mar: 'mr', may: 'ms', msa: 'ms',
  mya: 'my', nep: 'ne', nld: 'nl', nor: 'no', pan: 'pa', per: 'fa', pol: 'pl',
  por: 'pt', ron: 'ro', rum: 'ro', rus: 'ru', sin: 'si', spa: 'es', swa: 'sw',
  swe: 'sv', tam: 'ta', tel: 'te', tha: 'th', tur: 'tr', ukr: 'uk', urd: 'ur',
  vie: 'vi', zho: 'zh'
};

function _mapLanguage(language?: string | null): string {
  if (!language) return 'unknown';

  const [base, region] = language.toLowerCase().split('-');
  const mapped = LANGUAGE_CODES[base] || base;
  return region ? `${mapped}-${region}` : mapped;
}

function _normalizeAuthors(authors: any): string[] {
  if (!Array.isArray(authors)) return [];

  return authors
    .filter((author): author is string => typeof author === 'string' && author.length > 0)
    .map(author => {
      // ISBNdb commonly returns "Last, First"; only rewrite simple two-part names.
      const match = author.match(/^([^,]+),\s*([^,]+)$/);
      return match ? `${match[2].trim()} ${match[1].trim()}` : author;
    });
}

function _stringList(items: any): string[] {
  return Array.isArray(items)
    ? items.filter((item): item is string => typeof item === 'string' && item.length > 0)
    : [];
}

function _standardizeIsbndb(book: any): BookMetadata {
  const genres = _stringList(book.genres);
  const subjects = _stringList(book.subjects);
  const thema = Array.isArray(book.thema)
    ? book.thema.map((entry: any) => entry?.name).filter((name: any): name is string => typeof name === 'string' && name.length > 0)
    : [];

  const industryIdentifiers: IndustryIdentifier[] = [];
  if (book.isbn10) {
    industryIdentifiers.push({ type: 'ISBN_10', identifier: book.isbn10 });
  }
  if (book.isbn13) {
    industryIdentifiers.push({ type: 'ISBN_13', identifier: book.isbn13 });
  }

  return {
    title: book.title || '',
    authors: _normalizeAuthors(book.authors),
    publishedDate: book.date_published || '',
    publisher: book.publisher || '',
    description: book.synopsis || null,
    industryIdentifiers,
    pageCount: book.pages ?? null,
    printType: 'BOOK',
    categories: genres.length ? genres : (subjects.length ? subjects : thema),
    language: _mapLanguage(book.language),
    imageLinks: book.image ? { smallThumbnail: book.image, thumbnail: book.image } : undefined
  };
}

function _resolveIsbndb(isbn: string, options?: RequestOptions): Promise<BookMetadata> {
  const apiKey = process.env.ISBNDB_API_KEY;
  if (!apiKey) {
    return Promise.reject(new Error('ISBNDB_API_KEY environment variable is not set'));
  }

  const requestOptions = Object.assign({}, defaultOptions, options, {
    url: `${ISBNDB_API_BASE + ISBNDB_API_BOOK}/${encodeURIComponent(isbn)}`
  });

  return http.fetch(requestOptions.url!, {
    headers: Object.assign({
      'Authorization': apiKey,
      'Accept': 'application/json'
    }, requestOptions.headers),
    signal: AbortSignal.timeout(requestOptions.timeout ?? defaultOptions.timeout!),
  }).then(response => {
    _logQuota(PROVIDER_NAMES.ISBNDB, response.headers);
    if (!response.ok) {
      return response.json()
        .catch(() => null)
        .then((problem: any) => {
          const reason = problem && (
            typeof problem.errorMessage === 'string' ? problem.errorMessage :
            typeof problem.message === 'string' ? problem.message : ''
          );
          const detail = reason ? `: ${reason}` : '';
          throw new Error(`wrong response code: ${response.status}${detail}`);
        });
    }
    return response.json() as Promise<any>;
  }).then(data => {
    if (!data || !data.book) {
      throw new Error(`no book found with isbn: ${isbn}`);
    }
    return _standardizeIsbndb(data.book);
  });
}

interface QuotaHeaders {
  get(name: string): string | null;
}

function _formatDuration(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (hours) return minutes ? `${hours}h ${minutes}m` : `${hours}h`;
  if (minutes) return `${minutes}m`;
  return `${seconds}s`;
}

function _logQuota(provider: string, headers?: QuotaHeaders | null): void {
  if (!headers) return;

  if (provider === PROVIDER_NAMES.ISBNLAB) {
    const remaining = headers.get('x-ratelimit-remaining');
    if (remaining !== null) {
      console.error(`${provider}: ${remaining} remaining`);
    }
    return;
  }

  if (provider === PROVIDER_NAMES.ISBNDB) {
    const ratelimit = headers.get('ratelimit');
    const daily = ratelimit && /"daily";r=(\d+);t=(\d+)/.exec(ratelimit);
    if (daily) {
      const reset = _formatDuration(parseInt(daily[2], 10));
      console.error(`${provider}: ${daily[1]} remaining (resets in ${reset})`);
    }
  }
}

function _logProviderAttempt(provider: string, isbn: string): void {
  // stderr keeps stdout clean for callers that pipe isbn-format output.
  console.error(`Trying ${provider} for ISBN ${isbn}`);
}

/**
 * Calls the resolvers and returns the information based on isbn
 * @param {*} providers
 * @param {*} isbn
 * @param {*} options
 */
function _getBookInfo(providers: string[], isbn: string, options?: RequestOptions): Promise<BookMetadata> {
  const [firstProvider, ...remainingProviders] = providers;

  // Try the first provider..
  _logProviderAttempt(firstProvider, isbn);
  const seed = PROVIDER_RESOLVERS[firstProvider](isbn, options);

  // If there are no more providers, get out quickly! 🏃‍♂️
  if (!remainingProviders.length) return seed;

  // ...and set remaining providers as fallbacks!
  return remainingProviders
    .reduce((promise: Promise<BookMetadata>, provider: string) => {
      return promise.catch((err: Error) => {
        _logProviderAttempt(provider, isbn);
        return PROVIDER_RESOLVERS[provider](isbn, options);
      });
    }, seed);
}

/**
 * Parses arguments passed to `isbn.resolve`
 *
 * TODO: Reduce complexity by moving `options` to the last argument
 *
 * @param {*} args
 */
function _parseResolveArgs(args: any[]): { options: RequestOptions | null, callback: ProviderCallback | null } {
  let options = null
  let callback = null

  // resolve(isbn)
  if (args.length === 1) {
    options = null
    callback = null
  }
  // resolve(isbn, options), resolve(isbn, callback)
  else if (args.length === 2) {
    const isCallbackFn = typeof args[1] === 'function'

    options = isCallbackFn ? null : args[1]
    callback = isCallbackFn ? args[1] : null
  }
  // resolve(isbn, options, callback)
  else if (args.length === 3) {
    options = args[1]
    callback = args[2]
  }

  return { options, callback }
}

class Isbn {
  public PROVIDER_NAMES: typeof PROVIDER_NAMES;
  private _providers: string[];

  constructor() {
    // For usage outside this package!
    this.PROVIDER_NAMES = PROVIDER_NAMES;
    this._providers = [];
    this._resetProviders();
  }

  /**
   * Resets providers to the default set
   */
  _resetProviders(): void {
    this._providers = _defaultProviders();
  }

  /**
   * Provider API that gets chained before `resolve`. If this is specified, the
   * `resolve` fn will honor this order.
   *
   * @param {Array} providers - Array of providers. Must be one of more from `isbn.PROVIDER_NAMES`
   *
   * @example
   *
   * ```
   * isbn
   *  .provider([isbn.PROVIDER_NAMES.OPENLIBRARY, isbn.PROVIDER_NAMES.GOOGLE])
   *  .resolve(...)
   * ```
   */
  provider(providers: string[]): this {
    const providerValid = Array.isArray(providers);
    if (!providerValid) throw new Error('`providers` must be an array.');

    // If there is nothing in the providers array, do nothing.
    if (!providers.length) return this;

    // remove duplicates, if any
    providers = [...new Set(providers)];

    // Check to see if there are any unsupported providers in the list.
    const providersSupported = providers.reduce((acc: boolean, p: string) => {
      return acc && SUPPORTED_PROVIDERS.includes(p);
    }, true);
    if (!providersSupported) throw new Error(`Please pass in supported providers: ${SUPPORTED_PROVIDERS.join(', ')}.`);

    // All good, reset provider list
    this._providers = providers;
    return this;
  }

  /**
   * Resolves book info, given an isbn
   * @param {string} isbn
   */
  resolve(isbn: string, options?: RequestOptions | ProviderCallback, callback?: ProviderCallback): Promise<BookMetadata> | void {
    const parsedArgs = _parseResolveArgs(Array.from(arguments));
    const opts = parsedArgs.options;
    const cb = parsedArgs.callback;

    if (typeof (cb) === 'function') {
      // Callback mode - return void
      _getBookInfo(this._providers, isbn, opts || undefined)
        .then((book: BookMetadata) => {
          cb(null, book);
        })
        .catch((err: Error) => {
          cb(err, null);
        })
        .finally(() => {
          this._resetProviders();
        });
      return;
    } else {
      // Promise mode - return promise
      const promise = _getBookInfo(this._providers, isbn, opts || undefined)
        .finally(() => {
          this._resetProviders();
        });
      return promise;
    }
  }
}

// https://stackoverflow.com/a/54577682/209184
function isMochaRunning(context: any): boolean {
  return ['afterEach','after','beforeEach','before','describe','it'].every(function(functionName) {
    return context[functionName] instanceof Function;
  });
}

if (!isMochaRunning(global)) {
  const DEFAULT_FORMAT = '%A - %T (%Y) %I';
  const OPTIONS = meow(`
    Usage: ${path.basename(process.argv[1])} <isbn>

    Options:
      -f, --format=FORMAT       output format for book information
                                  %I0 for ISBN-10
                                  %I3 for ISBN-13
                                  %IS for ISSN
                                  %I for ISBN-13 or ISBN-10, whichever comes first
                                  %T for title + subtitle
                                  %Y for publication date
                                  %A for author(s)
                                  %D for description
                                  %P for publisher
                                  %J for raw JSON
                                  default is "${DEFAULT_FORMAT}"
      -p, --provider=LIST       comma-separated provider order to try:
                                  isbndb, isbnlab, google, openlibrary
                                  default is the configured providers in that
                                  order, then google and openlibrary
                                  (isbndb/isbnlab need their API keys)
      -s, --sanitize            sanitize the output as a valid filename
      -q, --quiet               quiet mode: don't output errors
      -h, --help                show usage information
      -v, --version             show version information
    `, {
      description: 'Identify a book by its ISBN and output formatted metadata.',
      importMeta: import.meta,
      flags: {
        format: {
          type: 'string',
          alias: 'f',
          default: DEFAULT_FORMAT
        },
        provider: {
          type: 'string',
          alias: 'p'
        },
        sanitize: {
          type: 'boolean',
          alias: 's',
          default: false
        },
        quiet: {
          type: 'boolean',
          alias: 'q',
          default: false
        },
        help: {
          type: 'boolean',
          alias: 'h'
        },
        version: {
          type: 'boolean',
          alias: 'v'
        }
      }
    }
  );

  if (OPTIONS.flags['help'] || !OPTIONS.input.length) {
    OPTIONS.showHelp();
  }

  (async () => {
    try {
      const output = await isbnFormat(OPTIONS.input[0], OPTIONS);
      console.log(output);
    } catch (e) {
      if (!OPTIONS.flags['quiet']) {
        console.error((e as Error).message);
      }
      process.exit(1);
    }
  })();
}

function parseProviders(input?: string): string[] | null {
  if (!input) return null;

  const providers = input.split(',').map(provider => provider.trim().toLowerCase()).filter(Boolean);
  return providers.length ? providers : null;
}

export async function isbnFormat(input: string, OPTIONS: FormatOptions): Promise<string | null> {
  return new Promise(function(resolve, reject) {
    const isbn = parseInput(input);
    if (!isbn) {
      reject(new Error(`Not a valid ISBN: ${input}`));
    } else {
      const isbnApi = new Isbn();
      const providers = parseProviders(OPTIONS.flags['provider']);
      if (providers) {
        isbnApi.provider(providers);
      }
      isbnApi.resolve(isbn.isbn13 ?? isbn.isbn10 ?? '', function(err: Error | null, book: BookMetadata | null) {
        if (err) {
          reject(new Error(`Failed to query ${input}: ${err}`));
        }
        else {
          try {
            resolve(formatBook(input, addIsbnIfNotThere(isbn, book!), OPTIONS));
          }
          catch (e) {
            reject(e);
          }
        }
      });
    }
  });
}

function parseInput(input: string): ISBN3Result | null {
  // Extract ISBN from input.
  const filename = path.basename(input, path.extname(input)).replace('-', '');
  const isbn = filename.match(/(?=[0-9X]{10}|(?=(?:[0-9]+[-– ]){3})[-– 0-9X]{13}|97[89][0-9]{10}|(?=(?:[0-9]+[-– ]){4})[-– 0-9]{17})(?:97[89][-– ]?)?[0-9]{1,5}[-– ]?[0-9]+[-– ]?[0-9]+[-– ]?[0-9X]/i);

  // Ignore invalid ISBN strings.
  return isbn ? isbn3.parse(isbn[0]) : null;
}

function addIsbnIfNotThere(isbn: ISBN3Result, book: BookMetadata): BookMetadata {
  if (!book.industryIdentifiers) {
    book.industryIdentifiers = [];
  }
  [
    { type: 'ISBN_10', identifier: () => isbn.isbn10 || '' },
    { type: 'ISBN_13', identifier: () => isbn.isbn13 || '' }
  ].forEach(i => {
    if (!book.industryIdentifiers.filter(id => id.type === i.type).length) {
      book.industryIdentifiers.push({ type: i.type, identifier: i.identifier() });
    }
  });

  return book;
}

function sanitizeFilename(title: string): string {
  // Unicode-aware string length because filesystems expect 255 _bytes_.
  const ellipsis = '…';
  const truncation = ((255 - Buffer.byteLength(ellipsis)) / 2) >> 0;
  const truncated = Buffer.byteLength(title) <= 255 ? title : `${title.slice(0, truncation)}${ellipsis}${title.slice(-truncation)}`;

  // Copied from https://github.com/parshap/node-sanitize-filename because we do our own truncation.
  const illegalRe = /[\/\?<>\\:\*\|"]/g;
  const controlRe = /[\x00-\x1f\x80-\x9f]/g;
  const reservedRe = /^\.+$/;
  const windowsReservedRe = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;
  const windowsTrailingRe = /[\. ]+$/;
  const replacement = ' ';

  return truncated
    .replace(illegalRe, replacement)
    .replace(controlRe, replacement)
    .replace(reservedRe, replacement)
    .replace(windowsReservedRe, replacement)
    .replace(windowsTrailingRe, replacement)
    .trim()
}

function formatBook(input: string, book: BookMetadata, OPTIONS: FormatOptions): string | null {
  // https://developers.google.com/books/docs/v1/reference/volumes
  const replacements: Record<string, (book: BookMetadata) => string | undefined> = {
    '%I0': (book: BookMetadata) => book.industryIdentifiers.find(id => id.type === 'ISBN_10')?.identifier,
    '%I3': (book: BookMetadata) => book.industryIdentifiers.find(id => id.type === 'ISBN_13')?.identifier,
    '%IS': (book: BookMetadata) => book.industryIdentifiers.find(id => id.type === 'ISSN')?.identifier,
    '%I': (book: BookMetadata) => book.industryIdentifiers.find(id => id.type === 'ISBN_13' || id.type === 'ISBN_10')?.identifier,
    '%T': (book: BookMetadata) => [].concat(book.title as any, book.subtitle as any).filter(v => v).join('. ').replace(':', '.').replace(/[\r\n\s]+/g, ' '),
    '%Y': (book: BookMetadata) => book.publishedDate?.match(/\d{4}/)?.[0],
    '%A': (book: BookMetadata) => book.authors?.join(', '),
    '%D': (book: BookMetadata) => book.description || '',
    '%P': (book: BookMetadata) => book.publisher,
    '%J': (book: BookMetadata) => JSON.stringify(book, null, '\t')
  }
  // Split the template, not the expanded values: metadata (including %J)
  // can contain whitespace, punctuation and even text that looks like a token.
  const tokens = new RegExp('(' + Object.keys(replacements).join('|') + ')', 'gi');
  const parts = OPTIONS.flags.format.split(tokens);
  let result = '';
  let literal = parts[0];

  for (let i = 1; i < parts.length; i += 2) {
    const pattern = parts[i].toUpperCase();
    const next = parts[i + 1];
    const field = replacements[pattern](book);

    if (field?.trim()) {
      result += literal + field;
      literal = next;
    }
    else {
      if (!OPTIONS.flags.quiet) console.warn(`Pattern ${pattern} empty for ${input}`);
      // Stop at whitespace or a neighbouring field's brackets, e.g. (%A)(%Y).
      const before = literal.replace(/[^\s\p{Pe}\p{Pf}]+$/u, '');
      const after = next.replace(/^[^\s\p{Ps}\p{Pi}]+/u, '');
      literal = /\s$/.test(before) && /^\s/.test(after)
        ? before.trimEnd() + ' ' + after.trimStart()
        : before + after;
      if (!result) literal = literal.trimStart();
      if (i === parts.length - 2) literal = literal.trimEnd();
    }
  }

  if (!result) return null;
  result += literal;

  return OPTIONS.flags['sanitize'] ? sanitizeFilename(result + path.extname(input)) : result;
}
