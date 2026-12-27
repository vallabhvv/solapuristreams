const never = async (_path: string): Promise<void> => {
  throw new Error('Folders cannot be opened from the browser.');
};

export const openPath = never;
export const revealItemInDir = never;
export const openUrl = async (url: string): Promise<void> => void window.open(url, '_blank', 'noopener');
