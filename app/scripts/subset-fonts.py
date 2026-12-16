#!/usr/bin/env python3
"""Builds the app's bundled fonts and icons.css from Nerd Fonts releases.

The fonts are Nerd Fonts' patched builds of Cascadia Code (named CaskaydiaCove),
Atkinson Hyperlegible Mono (named Atkynson Mono) and OpenDyslexic. Each one is cut
down to Latin text, a few symbols the app uses, and the Material Design icons listed
in ICONS below, then saved as WOFF2. The cut keeps the fonts small (the full files are
about 2-3 MB each). The fonts keep their Nerd Fonts names, so no reserved font name is
used for a modified version (SIL OFL 1.1, section 3).

Usage (needs Python 3 with fonttools and brotli: pip install fonttools brotli):
  1. Download CascadiaCode.zip, AtkinsonHyperlegibleMono.zip and OpenDyslexic.zip from
     https://github.com/ryanoasis/nerd-fonts/releases and unzip all three into one folder.
  2. python scripts/subset-fonts.py <that folder>
"""
import sys
from pathlib import Path
from fontTools import subset

# name -> Material Design Icons code point (Nerd Fonts md-* names, see glyphnames.json)
ICONS = {
    'artist': 0xF03D8,       # md-palette
    'tags': 0xF04FB,         # md-tag_multiple
    'pool': 0xF05DA,         # md-book_open_page_variant
    'set': 0xF0DF2,          # md-playlist_star
    'fav': 0xF02D1,          # md-heart
    'post': 0xF0339,         # md-link_variant
    'reverse': 0xF0977,      # md-image_search
    'browse': 0xF018B,       # md-compass
    'library': 0xF125F,      # md-bookshelf
    'following': 0xF009A,    # md-bell
    'compact': 0xF1259,      # md-archive_arrow_down
    'settings': 0xF0493,     # md-cog
    'history': 0xF02DA,      # md-history
    'play': 0xF040A,         # md-play
    'read': 0xF14F7,         # md-book_open_variant
    'selall': 0xF0139,       # md-checkbox_multiple_marked_outline
    'selnone': 0xF0137,      # md-checkbox_multiple_blank_outline
    'cbz': 0xF167E,          # md-book_arrow_down
    'remove': 0xF01B4,       # md-delete
    'save': 0xF01DA,         # md-download
    'open': 0xF03CC,         # md-open_in_new
    'jobs': 0xF0997,         # md-progress_download
    'close': 0xF0156,        # md-close
    'prev': 0xF0141,         # md-chevron_left
    'next': 0xF0142,         # md-chevron_right
    'check': 0xF012C,        # md-check
    'select': 0xF0756,       # md-format_list_checks
    'group': 0xF0832,        # md-shape_outline
    'search': 0xF0349,       # md-magnify
    'empty': 0xF120D,        # md-magnify_remove_outline
    'offline': 0xF0164,      # md-cloud_off_outline
    'alert': 0xF05D6,        # md-alert_circle_outline
    'info': 0xF02FC,         # md-information
    'lock': 0xF0341,         # md-lock_outline
    'dark': 0xF0594,         # md-weather_night
    'light': 0xF05A8,        # md-white_balance_sunny
    'theme': 0xF050E,        # md-theme_light_dark
    'font': 0xF06D6,         # md-format_font
    'filter': 0xF0236,       # md-filter_variant
    'account': 0xF0009,      # md-account_circle
}

# Latin text and the symbols the app writes (arrows, ✕ ✓ ▲ ▼ ▶ ☆ ★ ♡ ♥ and so on).
TEXT = ['U+0020-007E', 'U+00A0-017F', 'U+2000-206F', 'U+20AC', 'U+2122', 'U+2190-21FF', 'U+2212',
        'U+2300-23FF', 'U+25A0-25FF', 'U+2600-26FF', 'U+2700-27BF']

FONTS = [  # (source file, output file)
    ('CaskaydiaCoveNerdFontPropo-Regular.ttf', 'cascadia-400.woff2'),
    ('CaskaydiaCoveNerdFontPropo-SemiBold.ttf', 'cascadia-600.woff2'),
    ('CaskaydiaCoveNerdFontPropo-Bold.ttf', 'cascadia-700.woff2'),
    ('AtkynsonMonoNerdFontPropo-Regular.otf', 'atkinson-400.woff2'),
    ('AtkynsonMonoNerdFontPropo-Medium.otf', 'atkinson-600.woff2'),
    ('AtkynsonMonoNerdFontPropo-Bold.otf', 'atkinson-700.woff2'),
    ('OpenDyslexicNerdFontPropo-Regular.otf', 'opendyslexic-400.woff2'),
    ('OpenDyslexicNerdFontPropo-Bold.otf', 'opendyslexic-700.woff2'),
]


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    src = Path(sys.argv[1])
    app = Path(__file__).resolve().parent.parent
    out = app / 'renderer' / 'fonts'
    out.mkdir(exist_ok=True)
    unicodes = subset.parse_unicodes(','.join(TEXT)) + list(ICONS.values())
    for name, target in FONTS:
        found = next(src.rglob(name), None)
        if not found:
            sys.exit(f'Not found under {src}: {name}')
        opts = subset.Options()
        opts.flavor = 'woff2'
        opts.layout_features = ['kern', 'liga', 'calt', 'ccmp', 'locl', 'mark', 'mkmk', 'case', 'tnum', 'ss01', 'ss02']
        opts.name_IDs = ['*']
        opts.name_languages = ['*']
        opts.notdef_outline = True
        font = subset.load_font(str(found), opts)
        sub = subset.Subsetter(opts)
        sub.populate(unicodes=unicodes)
        sub.subset(font)
        subset.save_font(font, str(out / target), opts)
        print(f'{target}: {(out / target).stat().st_size // 1024} KB')
    css = ['/* Made by scripts/subset-fonts.py: Material Design icons from the bundled Nerd Fonts. */',
           '[data-ico]::before { font-family: var(--font-ui); font-weight: 400; display: inline-block; margin-right: .45em; line-height: 1; vertical-align: -0.08em; font-size: 1.12em; }',
           '[data-ico].ico-only::before { margin-right: 0; }']
    css += [f'[data-ico="{k}"]::before {{ content: "\\{v:X}" / ""; }}' for k, v in ICONS.items()]
    (app / 'renderer' / 'icons.css').write_text('\n'.join(css) + '\n', encoding='utf-8')
    print('icons.css written')


if __name__ == '__main__':
    main()
