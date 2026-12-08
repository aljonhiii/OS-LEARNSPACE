import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import multer from 'multer';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const UPLOADS_ROOT = path.resolve(__dirname, '../../uploads');
const MAX_UPLOAD_MB = Math.max(5, parseInt(process.env.MAX_UPLOAD_MB || '25', 10));

const SUBDIRS = ['courses', 'modules', 'materials', 'assignments', 'submissions', 'presentations', 'temp'];
for (const dir of SUBDIRS) {
  fs.mkdirSync(path.join(UPLOADS_ROOT, dir), { recursive: true });
}

const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);
const IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

const PDF_EXTS = new Set(['.pdf']);
const PDF_MIMES = new Set(['application/pdf', 'application/x-pdf']);

const DOC_EXTS = new Set(['.pdf', '.txt', '.md', '.pptx', '.docx', '.doc', '.ppt', '.csv', '.json', '.zip', '.png', '.jpg', '.jpeg', '.webp']);
const AI_SOURCE_EXTS = new Set(['.pdf', '.txt', '.md']);

const DANGEROUS_EXTS = new Set(['.exe', '.sh', '.bat', '.cmd', '.msi', '.js', '.mjs', '.cjs', '.php', '.py', '.rb', '.pl', '.dll', '.so', '.html', '.htm', '.svg']);

function createStorage(subdir) {
  const destDir = path.join(UPLOADS_ROOT, subdir);
  fs.mkdirSync(destDir, { recursive: true });
  return multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, destDir),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase().replace(/[^a-z0-9.]/g, '');
      cb(null, `${crypto.randomUUID()}${ext}`);
    }
  });
}

export function createUploader({ subdir, mode = 'document', maxMb }) {
  const limitMb = maxMb || (mode === 'image' ? 5 : MAX_UPLOAD_MB);

  return multer({
    storage: createStorage(subdir),
    limits: { fileSize: limitMb * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase();
      const mime = (file.mimetype || '').toLowerCase();

      if (DANGEROUS_EXTS.has(ext)) {
        return cb(new Error(`File type ${ext} is not permitted for security reasons.`));
      }

      if (mode === 'image') {
        if (!IMAGE_EXTS.has(ext) || !IMAGE_MIMES.has(mime)) {
          return cb(new Error('Only JPG, PNG, WebP, or GIF image files are allowed.'));
        }
        return cb(null, true);
      }

      if (mode === 'pdf') {
        if (!PDF_EXTS.has(ext) || (!PDF_MIMES.has(mime) && mime !== 'application/octet-stream')) {
          return cb(new Error('Only valid PDF documents (.pdf) are allowed.'));
        }
        return cb(null, true);
      }

      if (mode === 'ai-source') {
        if (!AI_SOURCE_EXTS.has(ext)) {
          return cb(new Error('AI extraction supports PDF (.pdf), plain text (.txt), and Markdown (.md) files.'));
        }
        return cb(null, true);
      }

      if (!DOC_EXTS.has(ext)) {
        return cb(new Error(`Unsupported file format (${ext || 'unknown'}). Allowed: PDF, PPTX, DOCX, TXT, MD, CSV, ZIP, images.`));
      }
      return cb(null, true);
    }
  });
}

/**
 * Validates file magic bytes after upload to prevent spoofed file extensions.
 */
export function validateUploadedFileSignature(filePath, expectedExt) {
  const ext = (expectedExt || path.extname(filePath)).toLowerCase();
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(16);
    const bytesRead = fs.readSync(fd, buf, 0, 16, 0);
    if (bytesRead === 0) return { valid: false, error: 'Uploaded file is empty.' };

    if (ext === '.pdf') {
      const header = buf.slice(0, 5).toString('ascii');
      if (header !== '%PDF-') {
        return { valid: false, error: 'File does not have a valid PDF signature (%PDF-).' };
      }
    } else if (ext === '.png') {
      if (buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47) {
        return { valid: false, error: 'Invalid PNG image header.' };
      }
    } else if (ext === '.jpg' || ext === '.jpeg') {
      if (buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) {
        return { valid: false, error: 'Invalid JPEG image header.' };
      }
    } else if (ext === '.gif') {
      const header = buf.slice(0, 4).toString('ascii');
      if (header !== 'GIF8') return { valid: false, error: 'Invalid GIF image header.' };
    } else if (ext === '.webp') {
      const riff = buf.slice(0, 4).toString('ascii');
      const webp = buf.slice(8, 12).toString('ascii');
      if (riff !== 'RIFF' || webp !== 'WEBP') return { valid: false, error: 'Invalid WebP image header.' };
    } else if (ext === '.pptx' || ext === '.docx' || ext === '.zip') {
      if (buf[0] !== 0x50 || buf[1] !== 0x4b) {
        return { valid: false, error: `Invalid ${ext.toUpperCase()} archive signature.` };
      }
    }
    return { valid: true };
  } finally {
    fs.closeSync(fd);
  }
}

export function toRelativeStoragePath(absolutePath) {
  return path.relative(UPLOADS_ROOT, absolutePath).replace(/\\/g, '/');
}

export function resolveSafeUploadPath(relativePath) {
  if (!relativePath) return null;
  const normalized = relativePath.replace(/^\/+/, '');
  const resolved = path.resolve(UPLOADS_ROOT, normalized);
  if (!resolved.startsWith(UPLOADS_ROOT + path.sep)) {
    return null;
  }
  return resolved;
}

export function deleteStoredFile(relativePath) {
  try {
    const absPath = resolveSafeUploadPath(relativePath);
    if (absPath && fs.existsSync(absPath)) {
      fs.unlinkSync(absPath);
    }
  } catch (err) {
    console.warn('Warning: could not remove stored file:', err.message);
  }
}

export function inferFileTypeFromExt(filename, fallback = 'pdf') {
  const ext = path.extname(filename || '').toLowerCase().replace('.', '');
  if (!ext) return fallback;
  if (ext === 'pdf') return 'pdf';
  if (['ppt', 'pptx'].includes(ext)) return 'pptx';
  if (['doc', 'docx', 'txt', 'md'].includes(ext)) return 'doc';
  if (['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(ext)) return 'image';
  if (['js', 'json', 'csv', 'sql', 'zip'].includes(ext)) return 'code';
  return ext;
}
