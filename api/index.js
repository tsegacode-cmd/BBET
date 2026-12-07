const app = require('../server');
const originalPathParameter = '__vercel_original_path';

module.exports = function handler(req, res) {
    const requestUrl = new URL(req.url, 'http://localhost');
    const originalPath = requestUrl.searchParams.get(originalPathParameter);

    if (originalPath && originalPath.startsWith('/') && !originalPath.startsWith('//')) {
        requestUrl.searchParams.delete(originalPathParameter);
        const pathUrl = new URL(originalPath, 'http://localhost');
        req.url = `${pathUrl.pathname}${requestUrl.search}`;
    }

    return app(req, res);
};
