const fs = require('fs');
const path = require('path');

let s3Client;

function getS3Client(configuration) {
    if (!s3Client) {
        const { S3Client } = require('@aws-sdk/client-s3');
        s3Client = new S3Client({
            region: configuration.region,
            endpoint: configuration.endpoint || undefined,
            forcePathStyle: Boolean(configuration.endpoint),
            credentials: {
                accessKeyId: configuration.accessKeyId,
                secretAccessKey: configuration.secretAccessKey
            }
        });
    }
    return s3Client;
}

function cloudinaryConfigured() {
    return Boolean(
        process.env.CLOUDINARY_CLOUD_NAME &&
        process.env.CLOUDINARY_API_KEY &&
        process.env.CLOUDINARY_API_SECRET
    );
}

function s3Configuration() {
    const accountId = process.env.R2_ACCOUNT_ID;
    const endpoint = process.env.S3_ENDPOINT ||
        (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : '');
    const bucket = process.env.S3_BUCKET || process.env.R2_BUCKET;
    const accessKeyId = process.env.S3_ACCESS_KEY_ID || process.env.R2_ACCESS_KEY_ID;
    const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY || process.env.R2_SECRET_ACCESS_KEY;
    if (!bucket || !accessKeyId || !secretAccessKey) return null;
    return {
        endpoint,
        bucket,
        accessKeyId,
        secretAccessKey,
        region: process.env.S3_REGION || process.env.R2_REGION || (accountId ? 'auto' : 'us-east-1'),
        publicBaseUrl: process.env.S3_PUBLIC_BASE_URL || process.env.R2_PUBLIC_BASE_URL || ''
    };
}

function safeFilename(filename) {
    const basename = path.basename(String(filename || 'upload'));
    return basename.replace(/[^A-Za-z0-9._-]/g, '-').replace(/^\.+/, '') || 'upload';
}

function isPublicAssetKey(key) {
    return /^site-branding\/site-(?:logo-[a-f0-9]{64}\.(?:jpg|png|webp)|favicon-[a-f0-9]{64}\.(?:ico|png))$/i.test(key) ||
        /^banner-videos\/[a-f0-9]{32}\.(?:mp4|webm)$/i.test(key);
}

function publicObjectUrl(key, configuration) {
    if (configuration.publicBaseUrl) {
        return `${configuration.publicBaseUrl.replace(/\/+$/, '')}/${key.split('/').map(encodeURIComponent).join('/')}`;
    }
    return `/api/public-uploads?key=${encodeURIComponent(key)}`;
}

function normalizePublicUrl(value) {
    if (typeof value !== 'string') return value;
    const configuration = s3Configuration();
    if (!configuration) return value;

    let url;
    try {
        url = new URL(value);
    } catch (error) {
        return value;
    }

    const bases = [];
    if (configuration.endpoint) {
        try {
            const endpoint = new URL(configuration.endpoint);
            bases.push({
                origin: endpoint.origin,
                pathname: `${endpoint.pathname.replace(/\/+$/, '')}/${encodeURIComponent(configuration.bucket)}/`
            });
        } catch (error) {
            return value;
        }
    } else {
        bases.push({
            origin: `https://${configuration.bucket}.s3.${configuration.region}.amazonaws.com`,
            pathname: '/'
        });
    }

    for (const base of bases) {
        if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) continue;
        let key;
        try {
            key = decodeURIComponent(url.pathname.slice(base.pathname.length));
        } catch (error) {
            return value;
        }
        if (isPublicAssetKey(key)) return publicObjectUrl(key, configuration);
    }
    return value;
}

async function saveLocal(buffer, options, filename) {
    const localFilename = filename;
    await fs.promises.mkdir(options.localDirectory, { recursive: true });
    const destination = path.join(options.localDirectory, localFilename);
    try {
        await fs.promises.writeFile(destination, buffer, { flag: 'wx' });
    } catch (error) {
        if (error.code !== 'EEXIST') throw error;
    }
    return `${options.localUrlPrefix.replace(/\/+$/, '')}/${encodeURIComponent(localFilename)}`;
}

function uploadToCloudinary(buffer, options, filename, folder) {
    const cloudinary = require('cloudinary').v2;
    cloudinary.config({
        cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
        api_key: process.env.CLOUDINARY_API_KEY,
        api_secret: process.env.CLOUDINARY_API_SECRET
    });
    const extension = path.extname(filename);
    const publicId = path.basename(filename, extension);
    const configuredFolder = process.env.CLOUDINARY_FOLDER || 'betki';
    const uploadFolder = [configuredFolder, folder].filter(Boolean).join('/');
    const resourceType = options.contentType.startsWith('video/') ? 'video' : 'image';

    return new Promise((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream({
            folder: uploadFolder,
            public_id: publicId,
            resource_type: resourceType,
            overwrite: false,
            unique_filename: false
        }, (error, result) => {
            if (error) return reject(error);
            if (!result || !result.secure_url) return reject(new Error('Cloudinary returned no public URL.'));
            resolve(result.secure_url);
        });
        stream.end(buffer);
    });
}

async function uploadToS3(buffer, options, filename, folder, configuration) {
    const { PutObjectCommand } = require('@aws-sdk/client-s3');
    const key = [folder, filename].filter(Boolean).join('/');
    await getS3Client(configuration).send(new PutObjectCommand({
        Bucket: configuration.bucket,
        Key: key,
        Body: buffer,
        ContentType: options.contentType
    }));

    return publicObjectUrl(key, configuration);
}

async function readPublicObject(key) {
    if (!isPublicAssetKey(key)) throw new Error('Public object key is not allowed.');
    const configuration = s3Configuration();
    if (!configuration) throw new Error('S3-compatible storage is not configured.');

    const { GetObjectCommand } = require('@aws-sdk/client-s3');
    const result = await getS3Client(configuration).send(new GetObjectCommand({
        Bucket: configuration.bucket,
        Key: key
    }));
    if (!result.Body || typeof result.Body.transformToByteArray !== 'function') {
        throw new Error('S3-compatible storage returned no readable object body.');
    }
    return {
        data: Buffer.from(await result.Body.transformToByteArray()),
        contentType: result.ContentType || 'application/octet-stream'
    };
}

async function uploadBuffer(buffer, options) {
    if (!Buffer.isBuffer(buffer) || !options || !options.localDirectory || !options.localUrlPrefix) {
        throw new TypeError('An upload buffer and local storage destination are required.');
    }

    const filename = safeFilename(options.filename);
    const folder = String(options.folder || '').split(/[\\/]+/).filter(Boolean).map(safeFilename).join('/');

    try {
        if (cloudinaryConfigured()) {
            return await uploadToCloudinary(buffer, options, filename, folder);
        }
        const configuration = s3Configuration();
        if (configuration) {
            return await uploadToS3(buffer, options, filename, folder, configuration);
        }
        return await saveLocal(buffer, options, filename);
    } catch (error) {
        console.warn('[STORAGE] External upload failed; saving file locally:', error.message);
        return saveLocal(buffer, options, filename);
    }
}

module.exports = { uploadBuffer, isPublicAssetKey, normalizePublicUrl, readPublicObject };
