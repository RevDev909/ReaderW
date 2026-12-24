import * as fs from 'fs';
import * as path from 'path';
import JSZip from 'jszip';
import { load } from 'cheerio';
import { LnReaderDb, NovelRow } from './db';
import { ChapterRow } from './novelService';

/**
 * EPUB import/export. Import creates a local novel (pluginId 'local',
 * category 2, chapters downloaded) in the Android layout; export
 * builds an EPUB 3 from downloaded chapters. See
 * understanding/plugins-reader/epub.md.
 */

function xmlText($: ReturnType<typeof load>, selector: string): string {
  return $(selector).first().text().trim();
}

export async function importEpub(
  db: LnReaderDb,
  dataDir: string,
  filePath: string,
): Promise<{ novelId: number; name: string; chapters: number }> {
  const zip = await JSZip.loadAsync(fs.readFileSync(filePath));
  const readText = async (name: string): Promise<string> => {
    const file = zip.file(name) ?? zip.file(decodeURIComponent(name));
    if (!file) throw new Error(`Missing ${name} in EPUB`);
    return file.async('string');
  };

  const container = load(await readText('META-INF/container.xml'), { xmlMode: true });
  const opfPath = container('rootfile').first().attr('full-path');
  if (!opfPath) throw new Error('Invalid EPUB: no rootfile');
  const opfDir = path.posix.dirname(opfPath);
  const resolve = (href: string) =>
    path.posix.normalize(path.posix.join(opfDir, decodeURIComponent(href.split('#')[0])));

  const opf = load(await readText(opfPath), { xmlMode: true });
  const fallbackName = path.basename(filePath).replace(/\.epub$/i, '');
  const name = xmlText(opf, 'title') || fallbackName || 'Untitled';
  const author = xmlText(opf, 'creator') || null;
  const artist = xmlText(opf, 'contributor') || null;
  const summary = xmlText(opf, 'description') || null;

  const manifest = new Map<string, { href: string; mediaType: string; properties: string }>();
  opf('manifest item').each((_, el) => {
    const $el = opf(el);
    manifest.set($el.attr('id') ?? '', {
      href: $el.attr('href') ?? '',
      mediaType: $el.attr('media-type') ?? '',
      properties: $el.attr('properties') ?? '',
    });
  });

  // Cover: meta name=cover -> properties=cover-image -> id cover-image.
  let coverHref: string | null = null;
  const coverMetaId = opf('meta[name="cover"]').attr('content');
  if (coverMetaId && manifest.get(coverMetaId)?.mediaType.startsWith('image/')) {
    coverHref = manifest.get(coverMetaId)!.href;
  }
  if (!coverHref) {
    for (const item of manifest.values()) {
      if (item.properties.includes('cover-image')) coverHref = item.href;
    }
  }
  if (!coverHref && manifest.get('cover-image')) {
    coverHref = manifest.get('cover-image')!.href;
  }

  // TOC labels from NCX or nav.
  const tocLabels = new Map<string, string>();
  for (const item of manifest.values()) {
    if (item.mediaType === 'application/x-dtbncx+xml') {
      try {
        const ncx = load(await readText(resolve(item.href)), { xmlMode: true });
        ncx('navPoint').each((_, el) => {
          const label = ncx(el).find('navLabel text').first().text().trim();
          const src = ncx(el).find('content').first().attr('src') ?? '';
          if (label && src) tocLabels.set(resolve(src), label);
        });
      } catch {
        /* ignore */
      }
    }
    if (item.properties.includes('nav')) {
      try {
        const nav = load(await readText(resolve(item.href)));
        nav('a').each((_, el) => {
          const label = nav(el).text().trim();
          const href = nav(el).attr('href') ?? '';
          if (label && href) {
            const navDir = path.posix.dirname(resolve(item.href));
            tocLabels.set(
              path.posix.normalize(path.posix.join(navDir, href.split('#')[0])),
              label,
            );
          }
        });
      } catch {
        /* ignore */
      }
    }
  }

  const spine: string[] = [];
  opf('spine itemref').each((_, el) => {
    const idref = opf(el).attr('idref') ?? '';
    const item = manifest.get(idref);
    if (item) spine.push(resolve(item.href));
  });
  if (!spine.length) throw new Error('Invalid EPUB: empty spine');

  db.run(
    `INSERT INTO Novel (path, pluginId, name, author, artist, summary, status, inLibrary, isLocal)
     VALUES (?, 'local', ?, ?, ?, ?, '', 1, 1)`,
    [`local-import-${Date.now()}`, name, author, artist, summary],
  );
  const novelId = db.get<{ id: number }>('SELECT MAX(id) AS id FROM Novel')!.id;
  const novelFolder = path.join(dataDir, 'Novels', 'local', String(novelId));
  fs.mkdirSync(novelFolder, { recursive: true });
  db.run('INSERT OR IGNORE INTO NovelCategory (novelId, categoryId) VALUES (?, 2)', [novelId]);

  let coverPath: string | null = null;
  if (coverHref) {
    const coverFile = zip.file(resolve(coverHref));
    if (coverFile) {
      const base = path.posix.basename(coverHref);
      coverPath = path.join(novelFolder, base);
      fs.writeFileSync(coverPath, await coverFile.async('nodebuffer'));
    }
  }
  db.run('UPDATE Novel SET path = ?, cover = ? WHERE id = ?', [
    `Novels/local/${novelId}`,
    coverPath ? `file:///${coverPath.replace(/\\/g, '/')}` : null,
    novelId,
  ]);

  // Static assets flattened into the novel folder (Android model).
  for (const item of manifest.values()) {
    if (item.mediaType.startsWith('image/') || item.mediaType === 'text/css') {
      const file = zip.file(resolve(item.href));
      if (!file) continue;
      const dest = path.join(novelFolder, path.posix.basename(item.href));
      if (!fs.existsSync(dest)) fs.writeFileSync(dest, await file.async('nodebuffer'));
    }
  }

  const now = new Date().toISOString();
  let previousTitle = '';
  let untitledCount = 0;
  for (let i = 0; i < spine.length; i++) {
    const chapterPath = spine[i];
    let title = tocLabels.get(chapterPath) ?? '';
    if (!title) {
      if (!previousTitle) {
        title = path.posix.basename(chapterPath).replace(/\.[^.]+$/, '');
      } else {
        untitledCount++;
        title = `${previousTitle} (${untitledCount + 1})`;
      }
    } else {
      untitledCount = 0;
    }
    previousTitle = title.replace(/ \(\d+\)$/, '');

    db.run(
      `INSERT INTO Chapter (novelId, path, name, releaseTime, isDownloaded, position)
       VALUES (?, ?, ?, ?, 1, ?)`,
      [novelId, `Novels/local/${novelId}/${i}`, title, now, i],
    );
    const chapterId = db.get<{ id: number }>('SELECT MAX(id) AS id FROM Chapter')!.id;

    const file = zip.file(chapterPath);
    if (!file) continue;
    let html = await file.async('string');
    // Rewrite references to flattened local files.
    html = html.replace(/(href|src)="([^"]+)"/g, (match, attr, value: string) => {
      if (/^(https?:|data:|#|mailto:)/i.test(value)) return match;
      const base = path.posix.basename(value.split('#')[0]);
      if (!base) return match;
      const local = path.join(novelFolder, base).replace(/\\/g, '/');
      return `${attr}="file:///${local}"`;
    });
    const folder = path.join(novelFolder, String(chapterId));
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'index.html'), html);
    fs.writeFileSync(path.join(folder, '.nomedia'), ',');
  }

  return { novelId, name, chapters: spine.length };
}

const escapeXml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export async function exportEpub(
  db: LnReaderDb,
  dataDir: string,
  novelId: number,
): Promise<{ buffer: Buffer; fileName: string; chapters: number }> {
  const novel = db.get<NovelRow>('SELECT * FROM Novel WHERE id = ?', [novelId]);
  if (!novel) throw new Error('Novel not found');
  const chapters = db.all<ChapterRow>(
    'SELECT * FROM Chapter WHERE novelId = ? AND isDownloaded = 1 ORDER BY position, page, id',
    [novelId],
  );
  const available = chapters.filter(ch =>
    fs.existsSync(
      path.join(dataDir, 'Novels', novel.pluginId, String(novel.id), String(ch.id), 'index.html'),
    ),
  );
  if (!available.length) throw new Error('No downloaded chapters to export');

  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="EPUB/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`,
  );
  zip.file(
    'EPUB/styles.css',
    'body{font-family:serif;line-height:1.5;padding:1em}img{max-width:100%}',
  );

  const imageItems: { id: string; href: string; mediaType: string }[] = [];
  const seenImages = new Map<string, string>();
  const chapterDocs: { id: string; href: string; title: string }[] = [];

  for (let i = 0; i < available.length; i++) {
    const ch = available[i];
    const htmlPath = path.join(
      dataDir, 'Novels', novel.pluginId, String(novel.id), String(ch.id), 'index.html',
    );
    const raw = fs.readFileSync(htmlPath, 'utf8');
    const $ = load(raw);
    $('script, iframe, object, embed').remove();
    $('img').each((_, el) => {
      const src = $(el).attr('src') ?? '';
      const local = src.startsWith('file://')
        ? decodeURIComponent(src.replace(/^file:\/\//, ''))
        : null;
      if (!local || !fs.existsSync(local)) {
        $(el).remove();
        return;
      }
      let href = seenImages.get(local);
      if (!href) {
        const ext = path.extname(local).toLowerCase() || '.png';
        href = `images/image-${seenImages.size}${ext}`;
        seenImages.set(local, href);
        zip.file(`EPUB/${href}`, fs.readFileSync(local));
        imageItems.push({
          id: `image-${imageItems.length}`,
          href,
          mediaType: ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : 'image/png',
        });
      }
      $(el).attr('src', `../${href}`);
      $(el).removeAttr('srcset');
    });
    const body = $('body').html() ?? $.html();
    const href = `text/chapter-${i}.xhtml`;
    chapterDocs.push({ id: `chapter-${i}`, href, title: ch.name });
    zip.file(
      `EPUB/${href}`,
      `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>${escapeXml(ch.name)}</title>
<link rel="stylesheet" type="text/css" href="../styles.css"/></head>
<body data-novel-id="${novel.id}" data-chapter-id="${ch.id}">${body}</body></html>`,
    );
  }

  let coverItem = '';
  if (novel.cover?.startsWith('file://')) {
    const local = decodeURIComponent(novel.cover.replace(/^file:\/\//, '').split('?')[0]);
    if (fs.existsSync(local)) {
      const ext = path.extname(local).toLowerCase() || '.png';
      zip.file(`EPUB/images/cover${ext}`, fs.readFileSync(local));
      coverItem = `<item id="cover-image" href="images/cover${ext}" media-type="image/png" properties="cover-image"/>`;
    }
  }

  zip.file(
    'EPUB/nav.xhtml',
    `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head><title>${escapeXml(novel.name)}</title></head><body>
<nav epub:type="toc"><ol>
${chapterDocs.map(c => `<li><a href="${c.href}">${escapeXml(c.title)}</a></li>`).join('\n')}
</ol></nav></body></html>`,
  );
  zip.file(
    'EPUB/toc.ncx',
    `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
<head><meta name="dtb:uid" content="urn:lnreader:${novel.pluginId}:${novel.id}"/></head>
<docTitle><text>${escapeXml(novel.name)}</text></docTitle><navMap>
${chapterDocs
  .map(
    (c, i) =>
      `<navPoint id="nav-${i}" playOrder="${i + 1}"><navLabel><text>${escapeXml(c.title)}</text></navLabel><content src="${c.href}"/></navPoint>`,
  )
  .join('\n')}
</navMap></ncx>`,
  );
  zip.file(
    'EPUB/content.opf',
    `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="bookid">urn:lnreader:${novel.pluginId}:${novel.id}</dc:identifier>
<dc:title>${escapeXml(novel.name)}</dc:title>
<dc:language>en</dc:language>
${novel.author ? `<dc:creator>${escapeXml(novel.author)}</dc:creator>` : ''}
${novel.summary ? `<dc:description>${escapeXml(novel.summary)}</dc:description>` : ''}
<meta property="dcterms:modified">${new Date().toISOString().replace(/\.\d+Z$/, 'Z')}</meta>
</metadata>
<manifest>
<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
<item id="styles" href="styles.css" media-type="text/css"/>
${coverItem}
${imageItems.map(im => `<item id="${im.id}" href="${im.href}" media-type="${im.mediaType}"/>`).join('\n')}
${chapterDocs.map(c => `<item id="${c.id}" href="${c.href}" media-type="application/xhtml+xml"/>`).join('\n')}
</manifest>
<spine toc="ncx">
${chapterDocs.map(c => `<itemref idref="${c.id}"/>`).join('\n')}
</spine></package>`,
  );

  const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  const fileName =
    novel.name.replace(/[\\/:*?"<>|]/g, '').trim().replace(/[. ]+$/, '') || 'novel';
  return { buffer, fileName: `${fileName}.epub`, chapters: available.length };
}
