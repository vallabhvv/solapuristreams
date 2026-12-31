import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { describePlaybackError } from '../utils/playbackError';
import './VideoErrorOverlay.css';

interface VideoErrorOverlayProps {
    error: string;
    onDismiss?: () => void;
    isSmall?: boolean;
}

export function VideoErrorOverlay({ error, onDismiss, isSmall = false }: VideoErrorOverlayProps) {
    const { t } = useTranslation('player');
    const [online, setOnline] = useState(navigator.onLine);
    useEffect(() => {
        const update = () => setOnline(navigator.onLine);
        window.addEventListener('online', update);
        window.addEventListener('offline', update);
        return () => {
            window.removeEventListener('online', update);
            window.removeEventListener('offline', update);
        };
    }, []);

    const { title, advice } = describePlaybackError(error, online);

    return (
        <div className={`video-error-overlay ${isSmall ? 'small' : ''}`} role="alert">
            <div className="video-error-content">
                <h3 className="video-error-title">{t(title)}</h3>
                <p className="video-error-advice">{advice ? t(advice) : error}</p>

                {onDismiss && (
                    <button className="video-error-dismiss" onClick={onDismiss}>
                        {t('dismiss')}
                    </button>
                )}
            </div>
        </div>
    );
}
