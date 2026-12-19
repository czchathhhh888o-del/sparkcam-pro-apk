import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { buildProjectZipBuffer } from './server/exportZip.ts';
import {
  downloadGitHubApkFromArtifact,
  getGitHubApkBuildStatus,
  prepareGitHubRepo,
  pushProjectToGitHub,
} from './server/githubPush.ts';
import { analyzeAndTunePhotoWithGemini, type AiCameraTuneRequest } from './server/cameraAi.ts';

const PORT = Number(process.env.PORT) || 3000;
const ROOT_DIR = process.cwd();

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '10mb' }));

function resolveSiteBaseUrl(req: Request): string {
  const envUrl = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (envUrl) return envUrl;
  const proto = req.headers['x-forwarded-proto'] || req.protocol || 'https';
  const host = req.headers['x-forwarded-host'] || req.get('host') || 'localhost:3000';
  return `${proto}://${host}`;
}

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    service: 'sparkcam-pro-studio',
  });
});

app.options('/api/camera/ai-enhance', (_req: Request, res: Response) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.status(204).end();
});

app.post('/api/camera/ai-enhance', async (req: Request, res: Response) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  try {
    const body = req.body as Partial<AiCameraTuneRequest>;
    if (!body?.imageBase64 || typeof body.imageBase64 !== 'string') {
      res.status(400).json({ error: 'imageBase64 is required.' });
      return;
    }
    const result = await analyzeAndTunePhotoWithGemini({
      imageBase64: body.imageBase64,
      mimeType: body.mimeType,
      mode: String(body.mode || 'photo'),
      zoomFactor: Number(body.zoomFactor) || 1,
      currentParams: body.currentParams || {
        exposureEv: 0,
        highlightRecovery: 0.55,
        shadowLift: 0.32,
        contrast: 0.14,
        clarity: 0.38,
        sharpness: 0.5,
        denoise: 0.25,
        warmth: 0.02,
        tint: 0,
        vibrance: 0.16,
        portraitBlur: 0,
        portraitFStop: 5.6,
      },
    });
    res.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'AI enhancement failed.';
    res.status(500).json({ error: message });
  }
});

app.get('/api/export-project-zip', (_req: Request, res: Response) => {
  try {
    const zipBuffer = buildProjectZipBuffer(ROOT_DIR);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="SparkCam-Pro-Android.zip"');
    res.send(zipBuffer);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to build project ZIP.',
    });
  }
});

app.post('/api/github-prep', async (req: Request, res: Response) => {
  try {
    const { token, repoName, isPrivate } = req.body as {
      token?: string;
      repoName?: string;
      isPrivate?: boolean;
    };
    const result = await prepareGitHubRepo({
      token: String(token || ''),
      repoName: String(repoName || 'sparkcam-pro-apk'),
      isPrivate: Boolean(isPrivate),
      rootDir: ROOT_DIR,
      apiBaseUrl: resolveSiteBaseUrl(req),
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to prepare GitHub repository.',
    });
  }
});

app.post('/api/push-to-github', async (req: Request, res: Response) => {
  try {
    const { token, repoName, isPrivate, prep } = req.body as {
      token?: string;
      repoName?: string;
      isPrivate?: boolean;
      prep?: Parameters<typeof pushProjectToGitHub>[0]['prep'];
    };
    const result = await pushProjectToGitHub({
      token: String(token || ''),
      repoName: String(repoName || 'sparkcam-pro-apk'),
      isPrivate: Boolean(isPrivate),
      rootDir: ROOT_DIR,
      apiBaseUrl: resolveSiteBaseUrl(req),
      prep,
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to push project to GitHub.',
    });
  }
});

app.post('/api/github-apk-status', async (req: Request, res: Response) => {
  try {
    const { token, owner, repo } = req.body as {
      token?: string;
      owner?: string;
      repo?: string;
    };
    const status = await getGitHubApkBuildStatus({
      token: String(token || ''),
      owner: String(owner || ''),
      repo: String(repo || ''),
    });
    res.json(status);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Could not fetch GitHub build status.',
    });
  }
});

app.post('/api/github-apk-download', async (req: Request, res: Response) => {
  try {
    const { token, owner, repo, artifactId } = req.body as {
      token?: string;
      owner?: string;
      repo?: string;
      artifactId?: number;
    };
    const file = await downloadGitHubApkFromArtifact({
      token: String(token || ''),
      owner: String(owner || ''),
      repo: String(repo || ''),
      artifactId: Number(artifactId),
    });
    res.setHeader(
      'Content-Type',
      file.isZipFallback ? 'application/zip' : 'application/vnd.android.package-archive'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.send(file.buffer);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Could not download APK.',
    });
  }
});

const server = http.createServer(app);

async function startServer(): Promise<void> {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        allowedHosts: true,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('index.html')) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      })
    );
    app.get('*', (_req: Request, res: Response) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build not found');
      }
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Spark3D Studio server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
