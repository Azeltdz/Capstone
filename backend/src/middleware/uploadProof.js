const multer = require('multer');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) =>
    ['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)
      ? cb(null, true)
      : cb(Object.assign(new Error('Photo must be a JPG, PNG or WebP image'), { badFile: true })),
}).single('proof');

module.exports = (req, res, next) =>
  upload(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ message: 'Photo is too large (max 8 MB)' });
    if (err.badFile || err.name === 'MulterError') return res.status(400).json({ message: err.message });
    next(err);
  });