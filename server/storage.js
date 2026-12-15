import fs from 'node:fs';
import path from 'node:path';
import { S3Client, PutObjectCommand, DeleteObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';

const cloudConfig = {
  endpoint: process.env.S3_ENDPOINT || '',
  region: process.env.S3_REGION || 'auto',
  bucket: process.env.S3_BUCKET || '',
  accessKeyId: process.env.S3_ACCESS_KEY_ID || '',
  secretAccessKey: process.env.S3_SECRET_ACCESS_KEY || '',
  publicBaseUrl: process.env.S3_PUBLIC_BASE_URL || '',
};

export function updateCloudConfig(next) {
  Object.assign(cloudConfig, next);
}

export function getCloudConfigStatus() {
  return {
    configured: Boolean(cloudConfig.bucket && cloudConfig.accessKeyId && cloudConfig.secretAccessKey),
    bucket: cloudConfig.bucket,
    region: cloudConfig.region,
    endpoint: cloudConfig.endpoint,
    publicBaseUrl: cloudConfig.publicBaseUrl,
  };
}

function createS3Client() {
  if (!cloudConfig.bucket || !cloudConfig.accessKeyId || !cloudConfig.secretAccessKey) {
    return null;
  }
  return new S3Client({
    region: cloudConfig.region || 'auto',
    endpoint: cloudConfig.endpoint || undefined,
    credentials: {
      accessKeyId: cloudConfig.accessKeyId,
      secretAccessKey: cloudConfig.secretAccessKey,
    },
    forcePathStyle: Boolean(cloudConfig.endpoint),
  });
}

export async function uploadToCloudIfEnabled(roomStorageMode, localFullPath, relKey, mimeType) {
  if (roomStorageMode !== 's3') return { provider: 'local', filePath: relKey };
  const client = createS3Client();
  if (!client) return { provider: 'local', filePath: relKey };

  const body = fs.readFileSync(localFullPath);
  await client.send(
    new PutObjectCommand({
      Bucket: cloudConfig.bucket,
      Key: relKey,
      Body: body,
      ContentType: mimeType || 'application/octet-stream',
    })
  );

  const base = cloudConfig.publicBaseUrl
    ? cloudConfig.publicBaseUrl.replace(/\/+$/, '')
    : cloudConfig.endpoint
      ? `${cloudConfig.endpoint.replace(/\/+$/, '')}/${cloudConfig.bucket}`
      : `https://${cloudConfig.bucket}.s3.${cloudConfig.region}.amazonaws.com`;

  // Remove local temp file once safely uploaded to S3/R2
  fs.unlink(localFullPath, () => {});
  return { provider: 's3', filePath: `${base}/${relKey}` };
}

export async function getFromCloud(filePathOrUrl) {
  const client = createS3Client();
  if (!client) throw new Error('S3/R2 is not configured');

  let key = filePathOrUrl;
  if (filePathOrUrl.startsWith('http')) {
    const u = new URL(filePathOrUrl);
    // Extract `<roomCode>/<filename>` from the end of the URL path
    const parts = u.pathname.split('/').filter(Boolean);
    key = parts.slice(-2).join('/');
  }

  const resp = await client.send(
    new GetObjectCommand({
      Bucket: cloudConfig.bucket,
      Key: key,
    })
  );
  return resp;
}

export async function deleteFromStorage(uploadsRoot, storageProvider, filePath) {
  if (storageProvider === 's3') {
    const client = createS3Client();
    if (!client) return;
    try {
      let key = filePath;
      if (filePath.startsWith('http')) {
        const url = new URL(filePath);
        key = url.pathname.split('/').filter(Boolean).slice(-2).join('/');
      }
      await client.send(new DeleteObjectCommand({ Bucket: cloudConfig.bucket, Key: key }));
    } catch {}
    return;
  }
  fs.unlink(path.join(uploadsRoot, filePath), () => {});
}

