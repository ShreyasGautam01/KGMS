import { useCallback } from 'react';
import { useDropzone } from 'react-dropzone';
import { Upload, X } from 'lucide-react';
import toast from 'react-hot-toast';

const ACCEPTED_TYPES = {
  'image/png': ['.png'],
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/gif': ['.gif'],
  'image/webp': ['.webp'],
};

const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10MB (aligned with backend)

export default function ImageUpload({ images = [], onAdd, onRemove }) {
  const onDrop = useCallback(
    (acceptedFiles) => {
      if (acceptedFiles.length > 0 && onAdd) {
        onAdd(acceptedFiles);
      }
    },
    [onAdd]
  );

  const onDropRejected = useCallback((fileRejections) => {
    const first = fileRejections?.[0];
    if (!first) return;
    const code = first.errors?.[0]?.code;
    if (code === 'file-too-large') {
      toast.error(`"${first.file?.name || 'Image'}" exceeds the 10MB size limit.`);
    } else if (code === 'file-invalid-type') {
      toast.error(`Unsupported file type "${first.file?.name || ''}". Use PNG, JPG, GIF, or WebP.`);
    } else {
      toast.error(first.errors?.[0]?.message || 'File upload rejected.');
    }
  }, []);

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    onDropRejected,
    accept: ACCEPTED_TYPES,
    maxSize: MAX_FILE_SIZE,
    multiple: true,
  });

  return (
    <div>
      {/* Drop zone */}
      <div
        {...getRootProps()}
        className={`image-upload-zone ${isDragActive ? 'drag-active' : ''}`}
      >
        <input {...getInputProps({ accept: 'image/png,image/jpeg,image/gif,image/webp,.png,.jpg,.jpeg,.gif,.webp' })} />
        <Upload size={24} />
        {isDragActive ? (
          <p>
            Drop images here…
          </p>
        ) : (
          <p>
            Drag &amp; drop images here, or <span className="accent">click to browse</span>
          </p>
        )}
        <p style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)', marginTop: 'var(--space-1)' }}>
          PNG, JPEG, GIF, WebP — Max 10MB
        </p>
      </div>

      {/* Preview grid */}
      {images.length > 0 && (
        <div className="image-preview-grid">
          {images.map((src, idx) => (
            <div key={idx} className="image-preview-item">
              <img src={src} alt={`Upload preview ${idx + 1}`} />
              {onRemove && (
                <button
                  className="remove-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRemove(idx);
                  }}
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
