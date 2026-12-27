import { useRef, useState } from 'react';
import { Upload, X } from 'lucide-react';
import toast from 'react-hot-toast';

const ALLOWED_MIME = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const ALLOWED_EXT = /\.(png|jpe?g|gif|webp)$/i;
const MAX_FILE_SIZE = 10 * 1024 * 1024;

export default function ImageUpload({ images = [], onAdd, onRemove }) {
  const inputRef = useRef(null);
  const [isDragActive, setIsDragActive] = useState(false);

  const handleFiles = (fileList) => {
    const valid = [];
    for (const file of Array.from(fileList || [])) {
      if (!ALLOWED_MIME.has(file.type) && !ALLOWED_EXT.test(file.name || '')) {
        toast.error(`Unsupported file type "${file.name || ''}". Use PNG, JPG, GIF, or WebP.`);
      } else if (file.size > MAX_FILE_SIZE) {
        toast.error(`"${file.name || 'Image'}" exceeds the 10MB size limit.`);
      } else {
        valid.push(file);
      }
    }
    if (valid.length > 0 && onAdd) onAdd(valid);
  };

  return (
    <div>
      <div
        role="button"
        tabIndex={0}
        onClick={() => inputRef.current?.click()}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && inputRef.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setIsDragActive(true); }}
        onDragLeave={() => setIsDragActive(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragActive(false);
          handleFiles(e.dataTransfer?.files);
        }}
        className={`image-upload-zone ${isDragActive ? 'drag-active' : ''}`}
      >
        <input
          ref={inputRef}
          type="file"
          multiple
          hidden
          accept="image/png,image/jpeg,image/gif,image/webp,.png,.jpg,.jpeg,.gif,.webp"
          onChange={(e) => {
            handleFiles(e.target.files);
            e.target.value = '';
          }}
        />
        <Upload size={24} />
        {isDragActive ? <p>Drop images here…</p> : <p>Drag &amp; drop images here, or <span className="accent">click to browse</span></p>}
        <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)', marginTop: 'var(--space-1)' }}>
          PNG, JPEG, GIF, WebP — Max 10MB
        </p>
      </div>

      {images.length > 0 && (
        <div className="image-preview-grid">
          {images.map((src, idx) => (
            <div key={idx} className="image-preview-item">
              <img src={src} alt={`Upload preview ${idx + 1}`} />
              {onRemove && (
                <button
                  className="remove-btn"
                  onClick={(e) => { e.stopPropagation(); onRemove(idx); }}
                  aria-label={`Remove image ${idx + 1}`}
                >
                  <X size={12} />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
