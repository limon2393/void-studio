// Browser bundle of the Vercel Blob uploader (built into public/vendor/blob-client.js).
import { uploadPresigned } from '@vercel/blob/client';
window.VercelBlobClient = { uploadPresigned };
