# isbn-info

[![npm version](https://badge.fury.io/js/isbn-info.svg)](https://badge.fury.io/js/isbn-info)
![GitHub Build Status](https://github.com/infojunkie/isbn-info/workflows/Test/badge.svg)

Console tools to identify books by their ISBN and output formatted metadata.

```
npm i -g isbn-info
isbn-format 0735619670
// => Steve McConnell - Code Complete (2004) 0735619670
```

## Usage

### isbn-format
```
  Identify a book by its ISBN and output formatted metadata.

  Usage: isbn-format <isbn>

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
                                default is "%A - %T (%Y) %I"
    -p, --provider=LIST       comma-separated provider order to try:
                                isbndb, isbnlab, google, openlibrary
                                default is the configured providers in that
                                order, then google and openlibrary
                                (isbndb/isbnlab need their API keys)
    -s, --sanitize            sanitize the output as a valid filename
    -q, --quiet               quiet mode: don't output errors
    -h, --help                show usage information
    -v, --version             show version information
```

Missing fields are omitted along with any adjoining non-whitespace characters
in the format string, up to the next space or token. For example, `%A - (%Y) %T`
becomes `Steve McConnell - Code Complete` if the book has no publication date.
If none of the requested fields are available, no filename is produced.

### Providers
`isbn-format` tries providers in order until one returns a book:

- `isbndb`: used first when `ISBNDB_API_KEY` is set (requires an ISBNdb subscription; rate limits depend on the plan).
- `isbnlab`: used next when `ISBNLAB_API_KEY` is set. Get a free token at <https://www.isbnlab.com/register> (free tier: 1 request/second, 1000 requests/day).
- `google`: uses `GOOGLE_BOOKS_API_KEY` when set.
- `openlibrary`: no key required.

Configured providers are tried first in that order, followed by `google, openlibrary`. With neither key, the default order is `google, openlibrary`. Use `-p/--provider` to override it, e.g. `isbn-format -p isbndb,google 9780735619678`.

Provider attempts and any remaining API quota reported by the provider are logged to stderr. ISBNdb daily quotas include the reset countdown; ISBNLab does not expose a reset time.

### isbn-detect
```
  Detect and output all ISBNs or ISSNs in the input block of text.

  Usage: isbn-detect < path/to/text-file

  Options:
    -t, --type=TYPE           type of information to extract:
                                ISBN (default)
                                ISSN
    -h, --help                show usage information
    -v, --version             show version information

```
### isbn-extract
To extract ISBN / ISSN from an ebook's contents:
```
isbn-extract [-p <pages>] [-h] [-a] [-t isbn|issn] /path/to/ebook
// => First found match (or all matches using -a) or exit code 1
```

Supported formats:
- epub using `mutool`
- pdf using `pdftotext`
- djvu using `djvutxt`

### isbn-bulk-rename
To rename the ebooks with ISBN filenames in a given folder:
```
isbn-bulk-rename /path/to/folder
```

To rename the ebooks by extracting ISBNs from the content in a given folder:
```
isbn-bulk-rename -x /path/to/folder
```

### Nautilus script
To wire `isbn-bulk-rename` into a GNOME Nautilus script:
- Install `libnotify-bin` or equivalent package that includes the `notify-send` command
- Create the following `~/.xsessionrc` file:
```
if [ -d "$HOME/.nvm" ]; then
  export NVM_DIR="$HOME/.nvm"

  # This loads nvm
  [ -s "$NVM_DIR/nvm.sh" ] && \. "$NVM_DIR/nvm.sh"
fi
```
- Restart your X session `sudo systemctl restart display-manager` (on modern Ubuntu systems)
- Create the following [Nautilus script](https://askubuntu.com/a/236415/54112) with an explanatory filename:
```
#!/bin/sh
for f in "$@"; do isbn-bulk-rename "$f"; done
notify-send -t 3000 "ISBN renaming done"
```

### Using API keys
If you have API keys for ISBNLab / ISBNdb / Google Books, you can do the following:

- Create a hidden file (`chmod 600`) with the keys, e.g. `~/.apikeys`:
```bash
export ISBNLAB_API_KEY=XXX
export ISBNDB_API_KEY=YYY
```
- Source this file in your `~/.bashrc` file:
```bash
. "$HOME/.apikeys"
```

- Source this file in your `~/.xsessionrc` file for the Nautilus scripts:
```bash
if [ -d "$HOME/.apikeys"]; then
  . "$HOME/.apikeys"
fi
```

## Development

```bash
git clone https://github.com/infojunkie/isbn-info
npm install
GOOGLE_BOOKS_API_KEY=your_api_key ISBNLAB_API_KEY=your_api_key ISBNDB_API_KEY=your_api_key npm test
npm run build
npm run link
```

Live API tests are skipped when the corresponding API key is not set.
