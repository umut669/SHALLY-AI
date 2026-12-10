import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

const HEX_REGEX = /^#[0-9A-Fa-f]{6}$/;

function sanitizeHex(value: unknown, fallback: string): string {
  if (typeof value === 'string' && HEX_REGEX.test(value.trim())) {
    return value.trim().toUpperCase();
  }
  return fallback;
}

function sanitizeText(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLength);
}

function validateImagePayload(
  base64Data: unknown,
  mimeType: unknown
): { data: string; mimeType: string } | { error: string } {
  if (typeof mimeType !== 'string' || !ALLOWED_MIME_TYPES.has(mimeType)) {
    return { error: 'Desteklenmeyen görsel formatı. Lütfen PNG, JPG, WebP veya GIF görseli yükleyin.' };
  }
  if (typeof base64Data !== 'string' || base64Data.length < 32) {
    return { error: 'Geçersiz veya boş görsel verisi.' };
  }
  const cleaned = base64Data.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
  if (cleaned.length > 14_000_000) {
    return { error: 'Görsel boyutu çok büyük. Lütfen 10 MB altında bir görsel yükleyin.' };
  }
  if (!/^[A-Za-z0-9+/=]+$/.test(cleaned)) {
    return { error: 'Hatalı görsel verisi.' };
  }
  return { data: cleaned, mimeType };
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function formatProfileContext(profile: unknown): string {
  if (!profile || typeof profile !== 'object') return 'Aktif kişisel tasarım profili yok.';
  const p = profile as Record<string, unknown>;
  if (!p.enabled) return 'Kullanıcı tasarım profili olmadan devam etmeyi seçti.';
  const styles = Array.isArray(p.preferredStyles)
    ? p.preferredStyles.filter((s) => typeof s === 'string').slice(0, 8).join(', ')
    : '';
  const colors = Array.isArray(p.preferredColors)
    ? p.preferredColors.filter((c) => typeof c === 'string').slice(0, 8).join(', ')
    : '';
  const direction = sanitizeText(p.creativeDirection, 400);
  const prefs = (p.visualPreferences && typeof p.visualPreferences === 'object')
    ? (p.visualPreferences as Record<string, unknown>)
    : {};
  return [
    `Aktif Kişisel Tasarım Profili (${sanitizeText(p.displayName, 60) || 'Stüdyo Kullanıcısı'}):`,
    styles ? `- Tercih Edilen Stiller: ${styles}` : '',
    colors ? `- Tercih Edilen Renkler: ${colors}` : '',
    prefs.lightingMood ? `- Işık Tercihi: ${sanitizeText(prefs.lightingMood, 100)}` : '',
    prefs.negativeSpace ? `- Boşluk Dengesi: ${sanitizeText(prefs.negativeSpace, 40)}` : '',
    prefs.typographyTone ? `- Tipografi Tonu: ${sanitizeText(prefs.typographyTone, 100)}` : '',
    direction ? `- Yaratıcı Yön: ${direction}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

function handleGeminiError(err: unknown, res: Response) {
  const message = err instanceof Error ? err.message : 'Beklenmeyen sunucu hatası';
  if (message.includes('429') || message.includes('RESOURCE_EXHAUSTED')) {
    return res.status(429).json({
      error: 'Ücretsiz Gemini kullanım kotası geçici olarak doldu. Lütfen kısa bir süre bekleyip tekrar deneyin.',
    });
  }
  if (message.includes('API_KEY_INVALID') || message.includes('PERMISSION_DENIED') || message.includes('403')) {
    return res.status(403).json({
      error: 'Gemini API anahtarı eksik veya yetkisiz. Lütfen Settings > Secrets bölümünden kontrol edin.',
    });
  }
  return res.status(500).json({
    error: `SHALLY işlemi tamamlayamadı: ${message}`,
  });
}

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: '15mb' }));

  app.get('/api/studio/status', (_req: Request, res: Response) => {
    const client = getGeminiClient();
    res.json({
      analysisAvailable: Boolean(client),
      analysisModel: 'gemini-4-hydrogen',
      imageSynthesisAvailable: false,
      imageSynthesisReason:
        'Piksel düzeyinde yapay zeka görsel üretimi ve arka plan değişimi ücretli bir Gemini Görsel API anahtarı gerektirir.',
    });
  });

  // Simple, warm Turkish studio assistant chat endpoint
  app.post('/api/studio/chat', async (req: Request, res: Response) => {
    const client = getGeminiClient();
    if (!client) {
      return res.status(503).json({
        error: 'GEMINI_API_KEY tanımlı değil. Lütfen Settings > Secrets panelinden ekleyin.',
      });
    }

    const message = sanitizeText(req.body?.message, 1200);
    if (!message) {
      return res.status(400).json({ error: 'Lütfen bir mesaj yazın.' });
    }

    const parts: Array<Record<string, unknown>> = [];
    if (req.body?.imageBase64 && req.body?.mimeType) {
      const validated = validateImagePayload(req.body.imageBase64, req.body.mimeType);
      if ('error' in validated) {
        return res.status(400).json({ error: validated.error });
      }
      parts.push({
        inlineData: {
          data: validated.data,
          mimeType: validated.mimeType,
        },
      });
    }

    const historyText = Array.isArray(req.body?.history)
      ? req.body.history
          .slice(-6)
          .map((item: unknown) => {
            if (!item || typeof item !== 'object') return '';
            const m = item as Record<string, unknown>;
            const roleLabel = m.role === 'user' ? 'Kullanıcı' : 'SHALLY';
            return `${roleLabel}: ${sanitizeText(m.text, 500)}`;
          })
          .filter(Boolean)
          .join('\n')
      : '';

    const profileContext = formatProfileContext(req.body?.designProfile);

    parts.push({
      text: [
        profileContext,
        historyText ? `Önceki Sohbet:\n${historyText}` : '',
        `Kullanıcının Mesajı: "${message}"`,
        'Görseli ve kullanıcının isteğini dikkate alarak samimi, sade, anlaşılır ve yapıcı Türkçe yanıt ver. Tasarım, renk, kompozisyon ve ışık konularında net ve pratik öneriler sun. Eğer piksel bazlı görsel oluşturma istenirse bunun şu an ücretsiz sürümde kapalı olduğunu nazikçe belirt ve stüdyodaki renk/çerçeve/fikir araçlarıyla neler yapabileceğini anlat.',
      ]
        .filter(Boolean)
        .join('\n\n'),
    });

    try {
      const response = await client.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: { parts },
        config: {
          systemInstruction:
            'Sen SHALLY, samimi, sıcakkanlı ve uzman bir yaratıcı tasarım asistanısın. Daima doğal, anlaşılır ve akıcı Türkçe konuş. Karmaşık teknik terimlere boğmadan kullanıcıyı yönlendir. Kısa ve net paragraflar veya sade maddeler kullan (en fazla 4-5 cümle). Orijinallik iddiasında bulunma.',
        },
      });

      return res.json({
        reply: (response.text ?? 'Şu an yanıt oluşturamadım, lütfen tekrar deneyin.').trim(),
      });
    } catch (err) {
      return handleGeminiError(err, res);
    }
  });

  app.post('/api/studio/analyze', async (req: Request, res: Response) => {
    const client = getGeminiClient();
    if (!client) {
      return res.status(503).json({
        error: 'GEMINI_API_KEY tanımlı değil. Görsel analiz için Settings > Secrets bölümünden ekleyin.',
      });
    }

    const validated = validateImagePayload(req.body?.imageBase64, req.body?.mimeType);
    if ('error' in validated) {
      return res.status(400).json({ error: validated.error });
    }

    const creativeIntention = sanitizeText(req.body?.creativeIntention, 800);
    const profileContext = formatProfileContext(req.body?.designProfile);

    try {
      const response = await client.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: {
          parts: [
            {
              inlineData: {
                data: validated.data,
                mimeType: validated.mimeType,
              },
            },
            {
              text: [
                'Bu görseli SHALLY yaratıcı tasarım stüdyosu asistanı olarak analiz et. Tüm metin alanlarını doğal, anlaşılır ve profesyonel TÜRKÇE ile doldur.',
                creativeIntention
                  ? `Kullanıcının Yaratıcı Amacı: "${creativeIntention}". Önce bu amacı anla ve değişiklik yapmadan önce orijinal görseldeki hangi önemli öğelerin korunması gerektiğini belirt.`
                  : 'Kullanıcı henüz özel bir değişiklik notu girmedi. Görselin tasarım potansiyelini yorumla ve korunması gereken temel öğeleri listele.',
                profileContext,
                'İncele: kompozisyon, görselde gözlemlenen 5-6 adet tam #RRGGBB HEX rengi, arka plan ve derinlik ayrımı, nesneler ve malzeme dokusu, ışık yönü/kalitesi/renk sıcaklığı ve genel tasarım stili.',
                'Ayrıca bu görsel ve ışığına uygun, her biri 4 uyumlu #RRGGBB renkten oluşan (Arka Plan, Çerçeve, Vurgu, Yazı rollerinde) 3 adet Yapay Zeka Renk Paleti önerisi üret.',
              ].join('\n\n'),
            },
          ],
        },
        config: {
          systemInstruction:
            'Sen SHALLY adlı deneyimli ve samimi bir sanat yönetmenisin. Tüm açıklamaları sade ve akıcı Türkçe ile yaz. Tüm renk kodları geçerli 6 haneli #RRGGBB formatında olmalıdır. Sahte puanlar veya karmaşık teknik jargon kullanma.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING },
              intentionAlignment: {
                type: Type.OBJECT,
                properties: {
                  understoodGoal: { type: Type.STRING },
                  elementsToPreserve: { type: Type.ARRAY, items: { type: Type.STRING } },
                  cautionNote: { type: Type.STRING },
                },
                required: ['understoodGoal', 'elementsToPreserve', 'cautionNote'],
              },
              composition: {
                type: Type.OBJECT,
                properties: {
                  framing: { type: Type.STRING },
                  focalPoint: { type: Type.STRING },
                  visualBalance: { type: Type.STRING },
                  geometryAndLines: { type: Type.STRING },
                  improvements: { type: Type.ARRAY, items: { type: Type.STRING } },
                },
                required: ['framing', 'focalPoint', 'visualBalance', 'geometryAndLines', 'improvements'],
              },
              lighting: {
                type: Type.OBJECT,
                properties: {
                  direction: { type: Type.STRING },
                  quality: { type: Type.STRING },
                  contrast: { type: Type.STRING },
                  colorTemperature: { type: Type.STRING },
                  improvements: { type: Type.ARRAY, items: { type: Type.STRING } },
                },
                required: ['direction', 'quality', 'contrast', 'colorTemperature', 'improvements'],
              },
              background: {
                type: Type.OBJECT,
                properties: {
                  currentSetting: { type: Type.STRING },
                  depthSeparation: { type: Type.STRING },
                  textureNotes: { type: Type.STRING },
                  distractions: { type: Type.STRING },
                },
                required: ['currentSetting', 'depthSeparation', 'textureNotes', 'distractions'],
              },
              objects: {
                type: Type.OBJECT,
                properties: {
                  primarySubject: { type: Type.STRING },
                  secondaryElements: { type: Type.ARRAY, items: { type: Type.STRING } },
                  materialObservations: { type: Type.STRING },
                },
                required: ['primarySubject', 'secondaryElements', 'materialObservations'],
              },
              designStyle: {
                type: Type.OBJECT,
                properties: {
                  primaryStyle: { type: Type.STRING },
                  mood: { type: Type.STRING },
                  typographySuggestion: { type: Type.STRING },
                  visualBalanceSuggestion: { type: Type.STRING },
                },
                required: ['primaryStyle', 'mood', 'typographySuggestion', 'visualBalanceSuggestion'],
              },
              extractedPalette: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    hex: { type: Type.STRING },
                    name: { type: Type.STRING },
                    role: { type: Type.STRING },
                    proportion: { type: Type.STRING },
                  },
                  required: ['hex', 'name', 'role', 'proportion'],
                },
              },
              recommendedPalettes: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    rationale: { type: Type.STRING },
                    colors: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          hex: { type: Type.STRING },
                          name: { type: Type.STRING },
                          role: { type: Type.STRING },
                        },
                        required: ['hex', 'name', 'role'],
                      },
                    },
                  },
                  required: ['title', 'rationale', 'colors'],
                },
              },
            },
            required: [
              'summary',
              'intentionAlignment',
              'composition',
              'lighting',
              'background',
              'objects',
              'designStyle',
              'extractedPalette',
              'recommendedPalettes',
            ],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());
      if (Array.isArray(parsed.extractedPalette)) {
        parsed.extractedPalette = parsed.extractedPalette.map((c: Record<string, unknown>) => ({
          ...c,
          hex: sanitizeHex(c.hex, '#52525B'),
        }));
      }
      if (Array.isArray(parsed.recommendedPalettes)) {
        parsed.recommendedPalettes = parsed.recommendedPalettes.map((pal: Record<string, unknown>) => ({
          ...pal,
          colors: Array.isArray(pal.colors)
            ? pal.colors.map((c: Record<string, unknown>) => ({
                ...c,
                hex: sanitizeHex(c.hex, '#2563EB'),
              }))
            : [],
        }));
      }
      return res.json(parsed);
    } catch (err) {
      return handleGeminiError(err, res);
    }
  });

  app.post('/api/studio/creative-direction', async (req: Request, res: Response) => {
    const client = getGeminiClient();
    if (!client) {
      return res.status(503).json({
        error: 'GEMINI_API_KEY tanımlı değil. Fikir üretimi için Settings > Secrets bölümünden ekleyin.',
      });
    }

    const validated = validateImagePayload(req.body?.imageBase64, req.body?.mimeType);
    if ('error' in validated) {
      return res.status(400).json({ error: validated.error });
    }

    const creativePrompt = sanitizeText(req.body?.creativePrompt, 1000);
    const bgStyle = sanitizeText(req.body?.background?.stylePreset, 120);
    const bgEnv = sanitizeText(req.body?.background?.environment, 120);
    const bgTexture = sanitizeText(req.body?.background?.texture, 120);
    const bgCustom = sanitizeText(req.body?.background?.customDescription, 400);
    const backdropHex = sanitizeHex(req.body?.colors?.backdropHex, '#F4F4F5');
    const accentHex = sanitizeHex(req.body?.colors?.accentHex, '#2563EB');
    const frameHex = sanitizeHex(req.body?.colors?.frameHex, '#FFFFFF');
    const profileContext = formatProfileContext(req.body?.designProfile);

    try {
      const response = await client.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: {
          parts: [
            {
              inlineData: {
                data: validated.data,
                mimeType: validated.mimeType,
              },
            },
            {
              text: [
                'SHALLY olarak bağımsız yaratıcı muhakeme kullanarak bu görsel için 3 farklı ve özgün tasarım yönü oluştur. Tüm açıklamaları, başlıkları ve notları akıcı TÜRKÇE yaz.',
                `Kullanıcının İstediği Yön: "${creativePrompt || 'Ana öğeyi koruyarak görseli modern, sade ve dikkat çekici bir editoryal tasarıma dönüştür.'}"`,
                `Arka Plan Tercihi: Stil=${bgStyle || 'Otomatik'}, Ortam=${bgEnv || 'Otomatik'}, Doku=${bgTexture || 'Otomatik'}, Özel="${bgCustom || 'Yok'}".`,
                `Mevcut Renkler: Arka Plan=${backdropHex}, Çerçeve=${frameHex}, Vurgu=${accentHex}.`,
                profileContext,
                'Her alternatif; yüklenen görseldeki ana öğeyi koruyarak yeni görsel fikirler, ışık uyumu, kısa Türkçe başlık/alt başlık tipografi önerileri (başlık en fazla 4-5 kelime) ve tuval renk değerleri sunmalıdır.',
                'DÜRÜSTLÜK KURALI: originalityNote alanında tasarımın kesinlikle tamamen özgün olduğunu asla iddia etme; yapay zekanın mevcut görsel yaklaşımlardan esinlendiğini ve özgünlüğün insan gözüyle doğrulanması gerektiğini Türkçe belirt.',
              ].join('\n\n'),
            },
          ],
        },
        config: {
          systemInstruction:
            'Sen SHALLY adlı yaratıcı tasarım yönetmenisin. Tüm metinleri anlaşılır Türkçe ile üret. Geçerli #RRGGBB renk kodları döndür.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              alternatives: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    title: { type: Type.STRING },
                    conceptSummary: { type: Type.STRING },
                    addedVisualElements: { type: Type.ARRAY, items: { type: Type.STRING } },
                    backgroundIntegration: { type: Type.STRING },
                    lightingAdjustment: { type: Type.STRING },
                    compositionRefinement: { type: Type.STRING },
                    typographyOverlay: {
                      type: Type.OBJECT,
                      properties: {
                        headline: { type: Type.STRING },
                        subline: { type: Type.STRING },
                        fontMood: { type: Type.STRING, enum: ['editorial', 'architectural', 'minimal'] },
                        placement: { type: Type.STRING, enum: ['top-left', 'bottom-left', 'bottom-center'] },
                        textColorHex: { type: Type.STRING },
                      },
                      required: ['headline', 'subline', 'fontMood', 'placement', 'textColorHex'],
                    },
                    colorApplication: {
                      type: Type.OBJECT,
                      properties: {
                        backdropHex: { type: Type.STRING },
                        frameHex: { type: Type.STRING },
                        accentHex: { type: Type.STRING },
                        gradeMood: {
                          type: Type.STRING,
                          enum: ['neutral', 'warm', 'cool', 'high-contrast', 'muted'],
                        },
                      },
                      required: ['backdropHex', 'frameHex', 'accentHex', 'gradeMood'],
                    },
                    synthesisPrompt: { type: Type.STRING },
                    originalityNote: { type: Type.STRING },
                  },
                  required: [
                    'id',
                    'title',
                    'conceptSummary',
                    'addedVisualElements',
                    'backgroundIntegration',
                    'lightingAdjustment',
                    'compositionRefinement',
                    'typographyOverlay',
                    'colorApplication',
                    'synthesisPrompt',
                    'originalityNote',
                  ],
                },
              },
            },
            required: ['alternatives'],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{"alternatives":[]}').trim());
      if (Array.isArray(parsed.alternatives)) {
        parsed.alternatives = parsed.alternatives.map((alt: Record<string, unknown>, idx: number) => {
          const colorApp = (alt.colorApplication as Record<string, unknown>) || {};
          const typo = (alt.typographyOverlay as Record<string, unknown>) || {};
          return {
            ...alt,
            id: sanitizeText(alt.id, 40) || `fikir-${idx + 1}`,
            typographyOverlay: {
              ...typo,
              textColorHex: sanitizeHex(typo.textColorHex, '#18181B'),
            },
            colorApplication: {
              ...colorApp,
              backdropHex: sanitizeHex(colorApp.backdropHex, backdropHex),
              frameHex: sanitizeHex(colorApp.frameHex, frameHex),
              accentHex: sanitizeHex(colorApp.accentHex, accentHex),
            },
          };
        });
      }
      return res.json(parsed);
    } catch (err) {
      return handleGeminiError(err, res);
    }
  });

  app.post('/api/studio/background-blueprint', async (req: Request, res: Response) => {
    const client = getGeminiClient();
    if (!client) {
      return res.status(503).json({
        error: 'GEMINI_API_KEY tanımlı değil. Arka plan planı için Settings > Secrets bölümünden ekleyin.',
      });
    }

    const validated = validateImagePayload(req.body?.imageBase64, req.body?.mimeType);
    if ('error' in validated) {
      return res.status(400).json({ error: validated.error });
    }

    const stylePreset = sanitizeText(req.body?.stylePreset, 120);
    const environment = sanitizeText(req.body?.environment, 120);
    const texture = sanitizeText(req.body?.texture, 120);
    const customDescription = sanitizeText(req.body?.customDescription, 500);
    const targetBackdropHex = sanitizeHex(req.body?.backdropHex, '#E4E4E7');
    const profileContext = formatProfileContext(req.body?.designProfile);

    try {
      const response = await client.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: {
          parts: [
            {
              inlineData: {
                data: validated.data,
                mimeType: validated.mimeType,
              },
            },
            {
              text: [
                'Bu görseldeki ana nesneyi bozmadan arka planı değiştirmek veya yeniden sahnelemek için teknik ve sanatsal bir Arka Plan Uyum Planı hazırla. Tüm açıklamaları anlaşılır TÜRKÇE yaz.',
                `Hedef Arka Plan Stili: ${stylePreset || 'Minimal Stüdyo'}`,
                `Hedef Ortam: ${environment || 'İç Mekan Stüdyo'}`,
                `Hedef Yüzey Dokusu: ${texture || 'Mat Sıva'}`,
                customDescription ? `Özel Arka Plan Tarifi: "${customDescription}"` : '',
                `Tercih Edilen Arka Plan Rengi: ${targetBackdropHex}`,
                profileContext,
                'Gölge yönü, kenar ışığı uyumu, renk yansıması düzeltmesi, yüzey teması, korunacak öğeler listesi, uyumlu HEX renkler ve ücretli görsel API bağlandığında kullanılabilecek hazır bir görsel üretim istemi sun.',
              ]
                .filter(Boolean)
                .join('\n\n'),
            },
          ],
        },
        config: {
          systemInstruction:
            'Sen SHALLY ışık ve kompozisyon yönetmenisin. Tüm alanları net, anlaşılır Türkçe ile doldur.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              integrationSummary: { type: Type.STRING },
              shadowDirection: { type: Type.STRING },
              edgeLightingNotes: { type: Type.STRING },
              colorSpillCorrection: { type: Type.STRING },
              surfaceMaterialMatch: { type: Type.STRING },
              preservationChecklist: { type: Type.ARRAY, items: { type: Type.STRING } },
              suggestedBackdropHex: { type: Type.STRING },
              suggestedAccentHex: { type: Type.STRING },
              readyPromptForPaidImageApi: { type: Type.STRING },
            },
            required: [
              'integrationSummary',
              'shadowDirection',
              'edgeLightingNotes',
              'colorSpillCorrection',
              'surfaceMaterialMatch',
              'preservationChecklist',
              'suggestedBackdropHex',
              'suggestedAccentHex',
              'readyPromptForPaidImageApi',
            ],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());
      parsed.suggestedBackdropHex = sanitizeHex(parsed.suggestedBackdropHex, targetBackdropHex);
      parsed.suggestedAccentHex = sanitizeHex(parsed.suggestedAccentHex, '#2563EB');
      return res.json(parsed);
    } catch (err) {
      return handleGeminiError(err, res);
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SHALLY Creative Studio running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start SHALLY server:', err);
  process.exit(1);
});
gradeMood: {
  type: Type.STRING,
  enum: ['neutral', 'warm', 'cool', 'high-contrast', 'muted'],
