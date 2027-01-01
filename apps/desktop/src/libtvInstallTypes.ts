// Browser-safe installation state. The renderer cannot choose commands, paths or downloads.
export type LibTVInstallation = {
  supported: boolean;
  stage: 'idle' | 'downloading' | 'verifying' | 'installing' | 'succeeded' | 'failed';
  received: number;
  total?: number;
  version?: string;
  message?: string;
};
