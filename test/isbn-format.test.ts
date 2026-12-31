import assert from 'assert';
import sinon, { SinonStub } from 'sinon';
import fs from 'fs';
import { http, isbnFormat, PROVIDER_RESOLVERS } from '../src/isbn-format.ts';

interface FormatOptions {
  flags: {
    quiet: boolean;
    sanitize: boolean;
    format: string;
    provider?: string;
  };
}

interface BookData {
  title?: string;
  authors?: string[];
  publishedDate?: string;
  industryIdentifiers?: Array<{
    type: string;
    identifier: string;
  }>;
  [key: string]: any;
}

describe('isbn-format', function() {
  let requestStub: SinonStub | null = null;
  let consoleErrorStub: SinonStub | null = null;

  beforeEach(function() {
    requestStub = sinon.stub(http, 'fetch');
    consoleErrorStub = sinon.stub(console, 'error');
    const bookData: BookData = JSON.parse(fs.readFileSync('./test/data/book.json', 'utf-8'));
    const isbnLabData: BookData = JSON.parse(fs.readFileSync('./test/data/isbnlab-book.json', 'utf-8'));
    const isbndbData: BookData = JSON.parse(fs.readFileSync('./test/data/isbndb-book.json', 'utf-8'));
    requestStub.callsFake(async (url: string) => {
      if (url.includes('isbnlab.com/api/book/isbn/')) {
        return {
          ok: true,
          status: 200,
          json: async () => isbnLabData
        };
      }
      if (url.includes('api2.isbndb.com/book/')) {
        return {
          ok: true,
          status: 200,
          json: async () => isbndbData
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          totalItems: 1,
          items: [{
            volumeInfo: bookData
          }]
        })
      };
    });
  });

  afterEach(function() {
    if (requestStub) {
      requestStub.restore();
    }
    if (consoleErrorStub) {
      consoleErrorStub.restore();
      consoleErrorStub = null;
    }
  });

  it('formats valid ISBNs', async function() {
    const tests: string[] = [
      '9780735619678',
      '978-0-735-61967-8',
      '/path/to/ebook/9780735619678.pdf',
      '/path/to/ebook/978-0-735-61967-8.pdf',
      '/path/to/ebook/Steve McConnell - Code Complete (2004) 9780735619678.pdf',
      '/path/to/ebook/Steve McConnell - Code Complete (2004) 978-0-735-61967-8.pdf',
      '9789819221165',
      '978-981-92-2116-5',
      '/path/to/ebook/9789819221165.pdf',
      '/path/to/ebook/978-981-92-2116-5.pdf',
    ];

    const options: FormatOptions = {
      flags: {
        'quiet': true,
        'sanitize': false,
        'provider': 'google',
        'format': '%A - (%Y) %T'
      }
    };

    for (const test of tests) {
      assert.strictEqual(await isbnFormat(test, options), 'Steve McConnell - (2004) Code Complete');
    }
  });

  it('accepts ISBNs with newly assigned registration ranges', async function() {
    const options: FormatOptions = {
      flags: {
        'quiet': true,
        'sanitize': false,
        'provider': 'google',
        'format': '%I3 %I0'
      }
    };

    assert.strictEqual(await isbnFormat('978-981-92-2116-5', options), '9789819221165 9819221161');
  });

  it('rejects invalid and missing ISBNs', async function() {
    const tests: string[] = [
      '9780735619677',
      '/path/to/ebook/9780735619677.pdf',
      '/path/to/ebook/Steve McConnell - Code Complete (2004) 9780735619677.pdf',
      '/path/to/ebook/Steve McConnell - Code Complete (2004).pdf',
    ];

    const options: FormatOptions = {
      flags: {
        'quiet': true,
        'sanitize': false,
        'provider': 'google',
        'format': '%A - (%Y) %T'
      }
    };

    for (const test of tests) {
      await assert.rejects(isbnFormat(test, options));
    }
  });

  it('omits a missing field and its surrounding punctuation', async function() {
    const book: BookData = JSON.parse(fs.readFileSync('./test/data/book.json', 'utf-8'));
    delete book.publishedDate;
    requestStub!.resolves({
      ok: true,
      status: 200,
      json: async () => ({
        totalItems: 1,
        items: [{ volumeInfo: book }]
      })
    });

    const options: FormatOptions = {
      flags: {
        'quiet': true,
        'sanitize': false,
        'provider': 'google',
        'format': '%A - (%Y) %T'
      }
    };

    assert.strictEqual(await isbnFormat('9780735619678', options), 'Steve McConnell - Code Complete');
    options.flags.format = '[%y] %T (%Y) %I3';
    assert.strictEqual(await isbnFormat('9780735619678', options), 'Code Complete 9780735619678');
    options.flags.format = '%T (%Y)';
    options.flags.sanitize = true;
    assert.strictEqual(await isbnFormat('9780735619678.pdf', options), 'Code Complete.pdf');
  });

  it('keeps token-like text in metadata and handles adjacent missing fields', async function() {
    const book = { title: 'Unknown', authors: ['A %Y'], publisher: '   ', description: '' };
    requestStub!.resolves({
      ok: true,
      status: 200,
      json: async () => ({ totalItems: 1, items: [{ volumeInfo: book }] })
    });
    const options = { flags: { quiet: true, sanitize: false, provider: 'google', format: '%T' } };
    assert.strictEqual(await isbnFormat('9780735619678', options), 'Unknown');
    options.flags.format = '%A [%P](%D) %T';
    assert.strictEqual(await isbnFormat('9780735619678', options), 'A %Y Unknown');
    options.flags.format = 'Books  by %A  (%Y)  %T';
    assert.strictEqual(await isbnFormat('9780735619678', options), 'Books  by A %Y Unknown');
    options.flags.format = '%T(%IS)%I0';
    assert.strictEqual(await isbnFormat('9780735619678', options), 'Unknown0735619670');
    options.flags.format = '[%T](%Y)«%I0»';
    assert.strictEqual(await isbnFormat('9780735619678', options), '[Unknown]«0735619670»');
    options.flags.format = '%J';
    const json = await isbnFormat('9780735619678', options);
    assert.ok(json!.includes('\n\t'));
    assert.deepStrictEqual(JSON.parse(json!).authors, ['A %Y']);
  });

  it('returns null on empty result', async function() {
    const book: BookData = JSON.parse(fs.readFileSync('./test/data/book.json', 'utf-8'));
    delete book.publishedDate;
    delete book.authors;
    delete book.title;
    requestStub!.resolves({
      ok: true,
      status: 200,
      json: async () => ({
        totalItems: 1,
        items: [{ volumeInfo: book }]
      })
    });

    const options: FormatOptions = {
      flags: {
        'quiet': true,
        'sanitize': false,
        'provider': 'google',
        'format': '%A - (%Y) %T'
      }
    };

    assert.strictEqual(await isbnFormat('9780735619678', options), null);
  });

  it('add ISBN if not present in source', async function() {
    const options: FormatOptions = {
      flags: {
        'quiet': true,
        'sanitize': false,
        'provider': 'google',
        'format': '%J'
      }
    };

    const result = await isbnFormat('9780735619678', options);
    const book: BookData = JSON.parse(result!);
    assert.deepStrictEqual(book.industryIdentifiers![1], { type: 'ISBN_10', identifier: '0735619670' });
    assert.deepStrictEqual(book.industryIdentifiers![2], { type: 'ISBN_13', identifier: '9780735619678' });
  });

  describe('ISBNLab provider', function() {
    let originalApiKey: string | undefined;
    let originalIsbndbKey: string | undefined;

    beforeEach(function() {
      originalApiKey = process.env.ISBNLAB_API_KEY;
      originalIsbndbKey = process.env.ISBNDB_API_KEY;
      delete process.env.ISBNDB_API_KEY; // keep ISBNLab first in the default chain
      process.env.ISBNLAB_API_KEY = 'test-key';
    });

    afterEach(function() {
      if (originalApiKey === undefined) {
        delete process.env.ISBNLAB_API_KEY;
      } else {
        process.env.ISBNLAB_API_KEY = originalApiKey;
      }
      if (originalIsbndbKey === undefined) {
        delete process.env.ISBNDB_API_KEY;
      } else {
        process.env.ISBNDB_API_KEY = originalIsbndbKey;
      }
    });

    it('maps ISBNLab book metadata', async function() {
      const book = await PROVIDER_RESOLVERS.isbnlab('9780735619678');

      assert.strictEqual(book.title, 'Code Complete');
      assert.strictEqual(book.subtitle, 'A Practical Handbook of Software Construction, Second Edition');
      assert.deepStrictEqual(book.authors, ['Steve McConnell']);
      assert.strictEqual(book.publisher, 'Microsoft Press');
      assert.strictEqual(book.publishedDate, '2004-06-09T00:00:00+00:00');
      assert.ok(book.description!.startsWith('<p>'), 'description should preserve HTML');
      assert.deepStrictEqual(book.industryIdentifiers, [
        { type: 'ISBN_10', identifier: '0735619670' },
        { type: 'ISBN_13', identifier: '9780735619678' }
      ]);
      assert.strictEqual(book.pageCount, 960);
      assert.deepStrictEqual(book.categories, [
        'COMPUTERS / Languages / General',
        'COMPUTERS / Distributed Systems / Client-Server Computing'
      ]);
      assert.strictEqual(book.language, 'en');
      assert.deepStrictEqual(book.imageLinks, {
        smallThumbnail: 'https://covers.isbnlab.com/9780735619678.jpg',
        thumbnail: 'https://covers.isbnlab.com/9780735619678.jpg'
      });
      assert.strictEqual(book.infoLink, 'https://www.isbnlab.com/book/9780735619678/code-complete');
      assert.strictEqual(book.printType, 'BOOK');

      const [url, init] = requestStub!.lastCall!.args as [string, any];
      assert.ok(url.endsWith('/api/book/isbn/9780735619678'), `unexpected URL: ${url}`);
      assert.strictEqual(init.headers.Authorization, 'Bearer test-key');
      assert.strictEqual(init.headers.Accept, 'application/ld+json');
    });

    it('looks up ISBN-10 values', async function() {
      await PROVIDER_RESOLVERS.isbnlab('0765302306');

      assert.ok(String(requestStub!.lastCall!.args[0]).endsWith('/api/book/isbn/0765302306'));
    });

    it('logs remaining ISBNLab quota', async function() {
      requestStub!.resolves({
        ok: true,
        status: 200,
        headers: new Headers({
          'x-ratelimit-remaining': '956',
          'x-ratelimit-limit': '1000',
          'x-ratelimit-retry-after': '0',
          'x-ratelimit-type': 'free'
        }),
        json: async () => JSON.parse(fs.readFileSync('./test/data/isbnlab-book.json', 'utf-8'))
      });

      await PROVIDER_RESOLVERS.isbnlab('9780735619678');

      assert.deepStrictEqual(consoleErrorStub!.getCalls().map(call => call.args[0]), ['isbnlab: 956 remaining']);
    });

    it('rejects without a request when the API key is missing', async function() {
      delete process.env.ISBNLAB_API_KEY;

      await assert.rejects(PROVIDER_RESOLVERS.isbnlab('9780735619678'), /ISBNLAB_API_KEY environment variable is not set/);
      assert.strictEqual(requestStub!.callCount, 0);
    });

    it('surfaces HTTP errors with the API detail', async function() {
      requestStub!.resolves({
        ok: false,
        status: 404,
        json: async () => ({ detail: 'Not Found' })
      });

      await assert.rejects(PROVIDER_RESOLVERS.isbnlab('9780000000000'), /wrong response code: 404: Not Found/);
    });

    it('handles missing ISBNLab fields', async function() {
      requestStub!.resolves({
        ok: true,
        status: 200,
        json: async () => ({
          isbn13: '9780735619678',
          title: null,
          subtitle: null,
          authors: null,
          publishers: null,
          imprint: null,
          genres: null,
          subjects: null,
          covers: null,
          publishDate: null,
          languageCode: null,
          numberOfPages: null,
          description: null,
          link: null
        })
      });

      const book = await PROVIDER_RESOLVERS.isbnlab('9780735619678');

      assert.strictEqual(book.title, '');
      assert.strictEqual(book.subtitle, undefined);
      assert.deepStrictEqual(book.authors, []);
      assert.strictEqual(book.publisher, '');
      assert.deepStrictEqual(book.categories, []);
      assert.strictEqual(book.language, 'unknown');
      assert.strictEqual(book.imageLinks, undefined);
      assert.strictEqual(book.publishedDate, '');
      assert.strictEqual(book.description, null);
      assert.strictEqual(book.pageCount, null);
      assert.strictEqual(book.infoLink, undefined);
    });

    it('prefers ISBNLab by default when the key is set', async function() {
      const options: FormatOptions = {
        flags: {
          'quiet': true,
          'sanitize': false,
          'format': '%A - (%Y) %T'
        }
      };

      const output = await isbnFormat('9780735619678', options);

      assert.strictEqual(output, 'Steve McConnell - (2004) Code Complete. A Practical Handbook of Software Construction, Second Edition');
      assert.ok(String(requestStub!.lastCall!.args[0]).includes('isbnlab.com/api/book/isbn/'));
    });

    it('can be selected explicitly', async function() {
      const options: FormatOptions = {
        flags: {
          'quiet': true,
          'sanitize': false,
          'provider': 'isbnlab,google',
          'format': '%T'
        }
      };

      const output = await isbnFormat('9780735619678', options);

      assert.strictEqual(output, 'Code Complete. A Practical Handbook of Software Construction, Second Edition');
      assert.ok(String(requestStub!.lastCall!.args[0]).includes('isbnlab.com/api/book/isbn/'));
    });

    it('logs each provider attempt to stderr', async function() {
      requestStub!.onFirstCall().resolves({
        ok: false,
        status: 404,
        json: async () => ({ detail: 'Not Found' })
      });

      const options: FormatOptions = {
        flags: {
          'quiet': true,
          'sanitize': false,
          'format': '%T'
        }
      };

      await isbnFormat('9780735619678', options);

      assert.deepStrictEqual(
        consoleErrorStub!.getCalls().map(call => call.args[0]),
        [
          'Trying isbnlab for ISBN 9780735619678',
          'Trying google for ISBN 9780735619678'
        ]
      );
    });

    it('rejects unknown providers', async function() {
      const options: FormatOptions = {
        flags: {
          'quiet': true,
          'sanitize': false,
          'provider': 'bogus',
          'format': '%T'
        }
      };

      await assert.rejects(isbnFormat('9780735619678', options), /Please pass in supported providers/);
    });
  });

  describe('ISBNdb provider', function() {
    let originalIsbndbKey: string | undefined;
    let originalIsbnLabKey: string | undefined;

    beforeEach(function() {
      originalIsbndbKey = process.env.ISBNDB_API_KEY;
      originalIsbnLabKey = process.env.ISBNLAB_API_KEY;
      delete process.env.ISBNLAB_API_KEY; // keep ISBNdb first in the default chain
      process.env.ISBNDB_API_KEY = 'test-key';
    });

    afterEach(function() {
      if (originalIsbndbKey === undefined) {
        delete process.env.ISBNDB_API_KEY;
      } else {
        process.env.ISBNDB_API_KEY = originalIsbndbKey;
      }
      if (originalIsbnLabKey === undefined) {
        delete process.env.ISBNLAB_API_KEY;
      } else {
        process.env.ISBNLAB_API_KEY = originalIsbnLabKey;
      }
    });

    it('maps ISBNdb book metadata', async function() {
      const book = await PROVIDER_RESOLVERS.isbndb('9780735619678');

      assert.strictEqual(book.title, 'Code Complete');
      assert.deepStrictEqual(book.authors, ['Steve McConnell', 'McConnell Steven C.']);
      assert.strictEqual(book.publisher, 'Microsoft Press');
      assert.strictEqual(book.publishedDate, '2004');
      assert.ok(book.description!.startsWith('Widely considered'), 'description should be mapped from synopsis');
      assert.deepStrictEqual(book.industryIdentifiers, [
        { type: 'ISBN_10', identifier: '0735619670' },
        { type: 'ISBN_13', identifier: '9780735619678' }
      ]);
      assert.strictEqual(book.pageCount, 914);
      assert.deepStrictEqual(book.categories, ['Technology', 'Medicine']);
      assert.strictEqual(book.language, 'en');
      assert.deepStrictEqual(book.imageLinks, {
        smallThumbnail: 'https://images.isbndb.com/covers/24897073482449.jpg',
        thumbnail: 'https://images.isbndb.com/covers/24897073482449.jpg'
      });
      assert.strictEqual(book.infoLink, undefined);
      assert.strictEqual(book.printType, 'BOOK');

      const [url, init] = requestStub!.lastCall!.args as [string, any];
      assert.ok(url.endsWith('/book/9780735619678'), `unexpected URL: ${url}`);
      assert.strictEqual(init.headers.Authorization, 'test-key');
      assert.strictEqual(init.headers.Accept, 'application/json');
    });

    it('looks up ISBN-10 values', async function() {
      await PROVIDER_RESOLVERS.isbndb('0765302306');

      assert.ok(String(requestStub!.lastCall!.args[0]).endsWith('/book/0765302306'));
    });

    it('logs remaining ISBNdb quota with reset countdown', async function() {
      requestStub!.resolves({
        ok: true,
        status: 200,
        headers: new Headers({
          'ratelimit': '"rate";r=59;t=0, "daily";r=4913;t=21375'
        }),
        json: async () => JSON.parse(fs.readFileSync('./test/data/isbndb-book.json', 'utf-8'))
      });

      await PROVIDER_RESOLVERS.isbndb('9780735619678');

      assert.deepStrictEqual(consoleErrorStub!.getCalls().map(call => call.args[0]), ['isbndb: 4913 remaining (resets in 5h 56m)']);
    });

    it('rejects without a request when the API key is missing', async function() {
      delete process.env.ISBNDB_API_KEY;

      await assert.rejects(PROVIDER_RESOLVERS.isbndb('9780735619678'), /ISBNDB_API_KEY environment variable is not set/);
      assert.strictEqual(requestStub!.callCount, 0);
    });

    it('surfaces HTTP errors with the API detail', async function() {
      requestStub!.resolves({
        ok: false,
        status: 404,
        headers: new Headers({ 'ratelimit': '"daily";r=4900;t=90' }),
        json: async () => ({ errorMessage: 'Book not found', message: 'Book not found' })
      });

      await assert.rejects(PROVIDER_RESOLVERS.isbndb('9780000000002'), /wrong response code: 404: Book not found/);
      assert.deepStrictEqual(consoleErrorStub!.getCalls().map(call => call.args[0]), ['isbndb: 4900 remaining (resets in 1m)']);
    });

    it('normalizes Last, First author names', async function() {
      requestStub!.resolves({
        ok: true,
        status: 200,
        json: async () => ({
          book: {
            title: 'Unknown',
            isbn13: '9780735619678',
            date_published: '2004',
            authors: ['McConnell, Steve', 'McConnell Steven C.', 'United States, Congress, House']
          }
        })
      });

      const book = await PROVIDER_RESOLVERS.isbndb('9780735619678');

      assert.deepStrictEqual(book.authors, ['Steve McConnell', 'McConnell Steven C.', 'United States, Congress, House']);
    });

    it('maps ISBNdb language codes', async function() {
      const languages: Array<[string, string]> = [
        ['eng', 'en'],
        ['pol', 'pl'],
        ['pt-br', 'pt-br'],
        ['xyz', 'xyz']
      ];

      for (const [language, expected] of languages) {
        requestStub!.resolves({
          ok: true,
          status: 200,
          json: async () => ({
            book: { title: 'Unknown', isbn13: '9780735619678', date_published: '2004', language }
          })
        });

        const book = await PROVIDER_RESOLVERS.isbndb('9780735619678');
        assert.strictEqual(book.language, expected);
      }
    });

    it('handles missing ISBNdb fields', async function() {
      requestStub!.resolves({
        ok: true,
        status: 200,
        json: async () => ({
          book: {
            title: 'Unknown',
            isbn13: '9780735619678',
            date_published: '2004'
          }
        })
      });

      const book = await PROVIDER_RESOLVERS.isbndb('9780735619678');

      assert.deepStrictEqual(book.authors, []);
      assert.strictEqual(book.publisher, '');
      assert.deepStrictEqual(book.categories, []);
      assert.strictEqual(book.language, 'unknown');
      assert.strictEqual(book.imageLinks, undefined);
      assert.strictEqual(book.description, null);
      assert.strictEqual(book.pageCount, null);
      assert.strictEqual(book.infoLink, undefined);
    });

    it('prefers ISBNdb by default when its key is set', async function() {
      const options: FormatOptions = {
        flags: {
          'quiet': true,
          'sanitize': false,
          'format': '%A - (%Y) %T'
        }
      };

      const output = await isbnFormat('9780735619678', options);

      assert.strictEqual(output, 'Steve McConnell, McConnell Steven C. - (2004) Code Complete');
      assert.ok(String(requestStub!.lastCall!.args[0]).includes('api2.isbndb.com/book/'));
    });

    it('prefers ISBNdb over ISBNLab when both keys are set', async function() {
      process.env.ISBNLAB_API_KEY = 'test-key';
      const options: FormatOptions = {
        flags: {
          'quiet': true,
          'sanitize': false,
          'format': '%A - (%Y) %T'
        }
      };

      await isbnFormat('9780735619678', options);

      assert.ok(String(requestStub!.lastCall!.args[0]).includes('api2.isbndb.com/book/'));
      assert.deepStrictEqual(
        consoleErrorStub!.getCalls().map(call => call.args[0]),
        ['Trying isbndb for ISBN 9780735619678']
      );
    });

    it('can be selected explicitly', async function() {
      requestStub!.onFirstCall().resolves({
        ok: false,
        status: 404,
        json: async () => ({ errorMessage: 'Book not found' })
      });
      const options: FormatOptions = {
        flags: {
          'quiet': true,
          'sanitize': false,
          'provider': 'google,isbndb',
          'format': '%T'
        }
      };

      await isbnFormat('9780735619678', options);

      assert.ok(String(requestStub!.lastCall!.args[0]).includes('api2.isbndb.com/book/'));
    });
  });

  it('falls back to Google when no provider API keys are configured', async function() {
    const originalIsbnLabKey = process.env.ISBNLAB_API_KEY;
    const originalIsbndbKey = process.env.ISBNDB_API_KEY;
    delete process.env.ISBNLAB_API_KEY;
    delete process.env.ISBNDB_API_KEY;
    try {
      const options: FormatOptions = {
        flags: {
          'quiet': true,
          'sanitize': false,
          'format': '%T'
        }
      };

      const output = await isbnFormat('9780735619678', options);

      assert.strictEqual(output, 'Code Complete');
      assert.ok(String(requestStub!.lastCall!.args[0]).includes('googleapis.com'));
    } finally {
      if (originalIsbnLabKey !== undefined) {
        process.env.ISBNLAB_API_KEY = originalIsbnLabKey;
      }
      if (originalIsbndbKey !== undefined) {
        process.env.ISBNDB_API_KEY = originalIsbndbKey;
      }
    }
  });

  describe('PROVIDER_RESOLVERS (live API)', function() {
    beforeEach(function() {
      // Restore the stub so real HTTP calls go through to external APIs.
      if (requestStub) {
        requestStub.restore();
        requestStub = null; // prevent outer afterEach from double-restoring
      }
    });

    it('_resolveGoogle returns book metadata from Google Books API', async function() {
      if (!process.env.GOOGLE_BOOKS_API_KEY) {
        this.skip();
      }

      const book = await PROVIDER_RESOLVERS.google('9780735619678');

      assert.strictEqual(book.title, 'Code Complete');
      assert.deepStrictEqual(book.authors, ['Steve McConnell']);
      assert.strictEqual(book.publishedDate, '2004');
      assert.strictEqual(book.language, 'en');
      assert.ok(book.publisher.length > 0, 'publisher should not be empty');
      assert.ok(book.pageCount! > 0, 'pageCount should be positive');
      assert.ok(book.description!.length > 0, 'description should not be empty');
    });

    it('_resolveOpenLibrary returns book metadata from OpenLibrary API', async function() {
      const book = await PROVIDER_RESOLVERS.openlibrary('9780201616224');

      assert.strictEqual(book.title, 'The Pragmatic Programmer');
      assert.ok(book.authors.length > 0, 'authors should not be empty');
      assert.strictEqual(book.publishedDate, '2000');
      assert.strictEqual(book.publisher, 'Addison-Wesley');
      assert.strictEqual(book.language, 'en');
      assert.strictEqual(typeof book.pageCount, 'number');
      assert.ok(book.pageCount! > 0, 'pageCount should be positive');
      // OpenLibrary maps subtitle to description
      assert.ok(book.description!.length > 0, 'description should not be empty');
    });

    it('_resolveIsbnLab returns book metadata from ISBNLab API', async function() {
      if (!process.env.ISBNLAB_API_KEY) {
        this.skip();
      }

      const book = await PROVIDER_RESOLVERS.isbnlab('9780735619678');

      assert.strictEqual(book.title, 'Code Complete');
      assert.deepStrictEqual(book.authors, ['Steve McConnell']);
      assert.ok(book.publishedDate.startsWith('2004'), 'publishedDate should start with 2004');
      assert.strictEqual(book.language, 'en');
      assert.ok(book.publisher.length > 0, 'publisher should not be empty');
      assert.ok(book.pageCount! > 0, 'pageCount should be positive');
      assert.ok(book.description!.length > 0, 'description should not be empty');
    });

    it('_resolveIsbndb returns book metadata from ISBNdb API', async function() {
      if (!process.env.ISBNDB_API_KEY) {
        this.skip();
      }

      const book = await PROVIDER_RESOLVERS.isbndb('9780735619678');

      assert.strictEqual(book.title, 'Code Complete');
      assert.ok(book.authors.includes('Steve McConnell'), 'authors should include Steve McConnell');
      assert.strictEqual(book.publisher, 'Microsoft Press');
      assert.ok(book.publishedDate.startsWith('2004'), 'publishedDate should start with 2004');
      assert.strictEqual(book.language, 'en');
      assert.ok(book.pageCount! > 0, 'pageCount should be positive');
      assert.ok(book.description!.length > 0, 'description should not be empty');
    });
  });

  it('sanitizes output on demand', async function() {
    const book: BookData = JSON.parse(fs.readFileSync('./test/data/book.json', 'utf-8'));
    book.title = `
      Lorem ipsum dolor sit amet, consectetur adipiscing elit. Praesent eleifend, elit ut molestie consequat, elit lectus eleifend sem, sit amet malesuada nulla justo et nisi. Ut ut risus mi. Nam quis risus ac eros lacinia maximus in eu nisl. Fusce a interdum augue. Sed blandit neque sed scelerisque rutrum. Ut eros mauris, efficitur non purus facilisis, convallis eleifend lectus. Sed pretium mauris lectus, ac posuere metus blandit ut. Interdum et malesuada fames ac ante ipsum primis in faucibus. Phasellus elementum, metus in imperdiet molestie, tortor nisl convallis odio, vitae sollicitudin nisl est vitae nulla. Fusce lobortis aliquam quam id ullamcorper. Maecenas in ipsum id ligula tempor scelerisque nec ac mauris. Mauris porttitor nunc sem, vel pellentesque dui gravida lobortis. Maecenas faucibus tristique egestas. Integer: dictum sapien dignissim venenatis consequat
      `.trim();
    requestStub!.resolves({
      ok: true,
      status: 200,
      json: async () => ({
        totalItems: 1,
        items: [{ volumeInfo: book }]
      })
    });

    const options: FormatOptions = {
      flags: {
        'quiet': true,
        'sanitize': true,
        'provider': 'google',
        'format': '%A - (%Y) %T'
      }
    };

    const filename = await isbnFormat('9780735619678.pdf', options);
    assert.strictEqual(Buffer.byteLength(filename!), 255);
    const expected = /Integer. dictum sapien dignissim venenatis consequat.pdf$/;
    assert(filename!.match(expected), `Expected value to match regex:\n\n${filename}\n\n${expected}`);
  });
});
