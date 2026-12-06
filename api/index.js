const backendHandler = require('../backend/server');

module.exports = async function handler(req, res) {
    const requestUrl = new URL(req.url || '/', `https://${req.headers.host || 'localhost'}`);
    const apiPath = requestUrl.searchParams.get('__api_path');

    if (apiPath !== null) {
        const normalizedPath = apiPath.replace(/^\/+/, '');
        if (!normalizedPath || normalizedPath.includes('\\') ||
            normalizedPath.split('/').some(segment => segment === '.' || segment === '..')) {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json');
            return res.end(JSON.stringify({ error: 'Invalid API route' }));
        }

        requestUrl.searchParams.delete('__api_path');
        const query = requestUrl.searchParams.toString();
        req.url = `/api/${normalizedPath}${query ? `?${query}` : ''}`;
    }

    return backendHandler(req, res);
};
