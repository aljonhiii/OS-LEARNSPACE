import fs from 'fs';
import path from 'path';
import JSZip from 'jszip';

const XML_ENTITIES = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&apos;': "'"
};

function decodeXml(str) {
  return String(str || '')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&(amp|lt|gt|quot|apos);/g, (m) => XML_ENTITIES[m] || m);
}

function extractParagraphsFromXml(fragment) {
  const paragraphs = [];
  const pRegex = /<a:p\b[^>]*>([\s\S]*?)<\/a:p>/g;
  let pMatch;
  while ((pMatch = pRegex.exec(fragment)) !== null) {
    const pBody = pMatch[1];
    const lvlMatch = pBody.match(/<a:pPr\b[^>]*\blvl="(\d+)"/);
    const level = lvlMatch ? parseInt(lvlMatch[1], 10) : 0;
    const isBullet =
      /<a:buChar\b|<a:buAutoNum\b/.test(pBody) && !/<a:buNone\b/.test(pBody);

    const textParts = [];
    const tRegex = /<a:t\b[^>]*>([\s\S]*?)<\/a:t>|<a:br\b[^>]*\/>/g;
    let tMatch;
    while ((tMatch = tRegex.exec(pBody)) !== null) {
      if (tMatch[0].startsWith('<a:br')) {
        textParts.push('\n');
      } else {
        textParts.push(decodeXml(tMatch[1]));
      }
    }

    const combined = textParts.join('').replace(/[ \t]+/g, ' ').trim();
    if (combined) {
      paragraphs.push({ text: combined, level, isBullet });
    }
  }
  return paragraphs;
}

function extractTablesFromSlide(slideXml) {
  const tables = [];
  const tblRegex = /<a:tbl\b[^>]*>([\s\S]*?)<\/a:tbl>/g;
  let tblMatch;
  while ((tblMatch = tblRegex.exec(slideXml)) !== null) {
    const rows = [];
    const trRegex = /<a:tr\b[^>]*>([\s\S]*?)<\/a:tr>/g;
    let trMatch;
    while ((trMatch = trRegex.exec(tblMatch[1])) !== null) {
      const cells = [];
      const tcRegex = /<a:tc\b[^>]*>([\s\S]*?)<\/a:tc>/g;
      let tcMatch;
      while ((tcMatch = tcRegex.exec(trMatch[1])) !== null) {
        const paras = extractParagraphsFromXml(tcMatch[1]);
        cells.push(paras.map((p) => p.text).join(' ').trim());
      }
      if (cells.length > 0) rows.push(cells);
    }
    if (rows.length > 0) tables.push(rows);
  }
  return tables;
}

function parseRelationships(relsXml) {
  const map = new Map();
  if (!relsXml) return map;
  const relRegex = /<Relationship\b([^>]+)\/>/g;
  let m;
  while ((m = relRegex.exec(relsXml)) !== null) {
    const attrs = m[1];
    const id = attrs.match(/\bId="([^"]+)"/)?.[1];
    const target = attrs.match(/\bTarget="([^"]+)"/)?.[1];
    const type = attrs.match(/\bType="([^"]+)"/)?.[1] || '';
    if (id && target) {
      map.set(id, { target, type });
    }
  }
  return map;
}

function resolveZipTarget(baseFile, target) {
  if (!target) return null;
  if (target.startsWith('/')) return target.slice(1);
  const dir = path.posix.dirname(baseFile);
  return path.posix.normalize(path.posix.join(dir, target));
}

function mimeFromImageExt(ext) {
  const e = ext.toLowerCase();
  if (e === '.png') return 'image/png';
  if (e === '.jpg' || e === '.jpeg') return 'image/jpeg';
  if (e === '.gif') return 'image/gif';
  if (e === '.webp') return 'image/webp';
  if (e === '.svg') return 'image/svg+xml';
  return null;
}

/**
 * Parses an OOXML `.pptx` file into clean, safe JSON slide objects suitable for
 * interactive 16:9 browser slide deck preview (titles, subtitles, bullets, tables,
 * embedded images, and speaker notes).
 */
export async function parsePptxFile(filePathOrBuffer) {
  const buffer = Buffer.isBuffer(filePathOrBuffer)
    ? filePathOrBuffer
    : fs.readFileSync(filePathOrBuffer);

  const zip = await JSZip.loadAsync(buffer);

  // Determine canonical slide order from ppt/presentation.xml + rels if available
  let slideEntries = [];
  const presXml = await zip.file('ppt/presentation.xml')?.async('string');
  const presRelsXml = await zip.file('ppt/_rels/presentation.xml.rels')?.async('string');

  if (presXml && presRelsXml) {
    const relMap = parseRelationships(presRelsXml);
    const sldIdRegex = /<p:sldId\b[^>]*r:id="([^"]+)"[^>]*\/?>/g;
    let m;
    while ((m = sldIdRegex.exec(presXml)) !== null) {
      const rel = relMap.get(m[1]);
      if (rel?.target) {
        const resolved = resolveZipTarget('ppt/presentation.xml', rel.target);
        if (resolved && zip.file(resolved)) {
          slideEntries.push(resolved);
        }
      }
    }
  }

  // Fallback: numeric sort of ppt/slides/slide*.xml
  if (slideEntries.length === 0) {
    slideEntries = Object.keys(zip.files)
      .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
      .sort((a, b) => {
        const na = parseInt(a.match(/slide(\d+)\.xml$/i)?.[1] || '0', 10);
        const nb = parseInt(b.match(/slide(\d+)\.xml$/i)?.[1] || '0', 10);
        return na - nb;
      });
  }

  // Extract deck metadata title if present
  let deckTitle = '';
  const coreXml = await zip.file('docProps/core.xml')?.async('string');
  if (coreXml) {
    const titleMatch = coreXml.match(/<dc:title\b[^>]*>([\s\S]*?)<\/dc:title>/);
    if (titleMatch) deckTitle = decodeXml(titleMatch[1]).trim();
  }

  const slides = [];

  for (let idx = 0; idx < slideEntries.length; idx++) {
    const slidePath = slideEntries[idx];
    const slideXml = await zip.file(slidePath)?.async('string');
    if (!slideXml) continue;

    let title = '';
    let subtitle = '';
    const bodyItems = [];
    const callouts = [];

    // Parse shapes individually so placeholders (title, subtitle, body, footer/slideNum) stay structured
    const spRegex = /<p:sp\b[^>]*>([\s\S]*?)<\/p:sp>/g;
    let spMatch;
    while ((spMatch = spRegex.exec(slideXml)) !== null) {
      const shapeXml = spMatch[1];
      const phType = shapeXml.match(/<p:ph\b[^>]*\btype="([^"]+)"/)?.[1] || '';

      // Skip slide numbers / footers / date placeholders
      if (phType === 'sldNum' || phType === 'dt' || phType === 'ftr') continue;

      const paras = extractParagraphsFromXml(shapeXml);
      if (paras.length === 0) continue;

      // Filter pure numeric page numbers or tiny "LearnSpace" slide badge footers
      const joined = paras.map((p) => p.text).join(' ').trim();
      if (/^\d{1,3}$/.test(joined)) continue;

      if ((phType === 'title' || phType === 'ctrTitle') && !title) {
        title = joined;
      } else if (phType === 'subTitle' && !subtitle) {
        subtitle = joined;
      } else {
        // Heuristics for custom slides built with PptxGenJS (no <p:ph> placeholders!)
        const fontSizes = [...shapeXml.matchAll(/\bsz="(\d+)"/g)].map((m) => parseInt(m[1], 10));
        const maxFont = fontSizes.length > 0 ? Math.max(...fontSizes) : 0;

        if (!title && maxFont >= 2200 && joined.length <= 140) {
          title = joined;
        } else if (title && !subtitle && idx === 0 && maxFont >= 1400 && joined.length <= 200) {
          subtitle = joined;
        } else if (/^key takeaway\s*:/i.test(joined) || /^takeaway\s*:/i.test(joined)) {
          callouts.push(joined.replace(/^(key\s+)?takeaway\s*:\s*/i, '').trim());
        } else {
          paras.forEach((p) => {
            // Skip tiny bottom footer captions created by slide generators
            if (maxFont > 0 && maxFont <= 950 && /learnspace|slide\s+\d+/i.test(p.text)) return;
            bodyItems.push(p);
          });
        }
      }
    }

    // If no title was detected via placeholders or large font, promote the first short body item
    if (!title && bodyItems.length > 0 && bodyItems[0].text.length <= 110) {
      title = bodyItems.shift().text;
    }

    const tables = extractTablesFromSlide(slideXml);

    // Check slide relationships for speaker notes and embedded raster images
    const slideBaseName = path.posix.basename(slidePath);
    const relsPath = `ppt/slides/_rels/${slideBaseName}.rels`;
    const slideRelsXml = await zip.file(relsPath)?.async('string');
    const slideRelMap = parseRelationships(slideRelsXml);

    let notes = '';
    const images = [];

    for (const [, rel] of slideRelMap.entries()) {
      if (rel.type.includes('notesSlide')) {
        const notesPath = resolveZipTarget(slidePath, rel.target);
        const notesXml = notesPath ? await zip.file(notesPath)?.async('string') : null;
        if (notesXml) {
          const noteParas = extractParagraphsFromXml(notesXml)
            .map((p) => p.text)
            .filter((t) => !/^\d{1,3}$/.test(t));
          notes = noteParas.join('\n').trim();
        }
      } else if (rel.type.includes('/image') && images.length < 3) {
        const imgPath = resolveZipTarget(slidePath, rel.target);
        const imgEntry = imgPath ? zip.file(imgPath) : null;
        const mime = imgPath ? mimeFromImageExt(path.posix.extname(imgPath)) : null;
        if (imgEntry && mime) {
          const imgBuf = await imgEntry.async('nodebuffer');
          // Only inline reasonably sized images (<= 300 KB) to keep preview payload snappy
          if (imgBuf.length <= 300 * 1024) {
            images.push({
              name: path.posix.basename(imgPath),
              dataUrl: `data:${mime};base64,${imgBuf.toString('base64')}`
            });
          }
        }
      }
    }

    slides.push({
      slideNumber: idx + 1,
      isTitleSlide: idx === 0 && bodyItems.length <= 2 && tables.length === 0,
      title: title || `Slide ${idx + 1}`,
      subtitle,
      bullets: bodyItems.map((b) => ({
        text: b.text.replace(/^[•▪▸\-–]\s*/, ''),
        level: b.level,
        isBullet: b.isBullet
      })),
      takeaway: callouts[0] || '',
      tables,
      images,
      notes
    });
  }

  return {
    deckTitle: deckTitle || slides[0]?.title || 'PowerPoint Presentation',
    slideCount: slides.length,
    slides
  };
}
