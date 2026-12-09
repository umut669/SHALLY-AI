import React, { useState, useEffect, useRef } from 'react';
import {
  Upload,
  Sun,
  Moon,
  Wand2,
  RefreshCw,
  User,
  Type as TypeIcon,
  Lock,
  Loader2,
  AlertCircle,
  Image as ImageIcon,
  Send,
  MessageCircle,
  Download,
} from 'lucide-react';
import type {
  StudioAnalysis,
  CreativeAlternative,
  BackgroundBlueprint,
  BackgroundSettings,
  CanvasStyleSettings,
  UserDesignProfile,
  ChatMessage,
} from './types/studio';
import {
  fileToLoadedImage,
  urlToLoadedImage,
  extractLocalPixelPalette,
  renderStudioComposition,
  type LoadedImagePayload,
} from './utils/canvasStudio';
import { BeforeAfterCompare } from './components/BeforeAfterCompare';
import { AnalysisPanel } from './components/AnalysisPanel';
import { BackgroundEditorPanel } from './components/BackgroundEditorPanel';
import { ColorControlPanel } from './components/ColorControlPanel';
import { CreativeConceptsPanel } from './components/CreativeConceptsPanel';
import { DesignProfileModal } from './components/DesignProfileModal';

const STARTER_SAMPLES = [
  {
    id: 'brand-mark',
    label: 'Marka Logosu',
    url: '/assets/aistudio/WhatsApp_Image_2026-12-09_at_19.54.04_bad1c375.jpeg',
  },
  {
    id: 'chair',
    label: 'Tasarım Koltuk',
    url: '/src/assets/images/sample_editorial_chair_1796834384792.jpg',
  },
  {
    id: 'botanical',
    label: 'Botanik Natürmort',
    url: '/src/assets/images/sample_botanical_stilllife_1796834386952.jpg',
  },
];

const DEFAULT_CANVAS_SETTINGS: CanvasStyleSettings = {
  backdropHex: '#ECEAE4',
  frameHex: '#F9F8F5',
  accentHex: '#2563EB',
  textColorHex: '#FFFFFF',
  framePadding: 20,
  borderRadius: 8,
  aspectRatio: 'original',
  gradeMood: 'neutral',
  tintOpacity: 0,
  vignette: 0.08,
  showTypographyOverlay: false,
  headline: '',
  subline: '',
  fontMood: 'architectural',
  overlayPlacement: 'bottom-left',
};

const DEFAULT_BACKGROUND_SETTINGS: BackgroundSettings = {
  stylePreset: 'Mimari Stüdyo',
  environment: 'Gün Işığı Alan İç Mekan',
  texture: 'Mat Kireç Sıva',
  customDescription: '',
};

const DEFAULT_PROFILE: UserDesignProfile = {
  enabled: false,
  displayName: '',
  preferredStyles: ['Minimalist Editoryal'],
  preferredColors: ['#ECEAE4', '#18181B', '#2563EB'],
  visualPreferences: {
    lightingMood: 'Yumuşak doğal gün ışığı',
    negativeSpace: 'balanced',
    typographyTone: 'Net mimari sans ve editoryal serif dengesi',
  },
  creativeDirection: '',
  updatedAt: '',
};

const QUICK_CHAT_SUGGESTIONS = [
  'Bu markayı nasıl daha güçlü gösterebiliriz?',
  'Bu görsele uygun renk önerir misin?',
  'Kompozisyonda neyi iyileştirebiliriz?',
];

type StudioTab = 'analysis' | 'background' | 'colors' | 'concepts';

const PROFILE_STORAGE_KEY = 'shally_design_profile_v1';
const THEME_STORAGE_KEY = 'shally_theme_v1';

export default function App() {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [isDark, setIsDark] = useState<boolean>(() => {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'dark') return true;
    if (saved === 'light') return false;
    return false;
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
    localStorage.setItem(THEME_STORAGE_KEY, isDark ? 'dark' : 'light');
  }, [isDark]);

  const [profile, setProfile] = useState<UserDesignProfile>(() => {
    try {
      const raw = localStorage.getItem(PROFILE_STORAGE_KEY);
      if (raw) return JSON.parse(raw) as UserDesignProfile;
    } catch {
      // ignore storage errors
    }
    return DEFAULT_PROFILE;
  });
  const [isProfileOpen, setIsProfileOpen] = useState(false);

  const [imagePayload, setImagePayload] = useState<LoadedImagePayload | null>(null);
  const [composedDataUrl, setComposedDataUrl] = useState<string>('');
  const [localPixelColors, setLocalPixelColors] = useState<string[]>([]);
  const [activeTab, setActiveTab] = useState<StudioTab>('analysis');

  const [canvasSettings, setCanvasSettings] = useState<CanvasStyleSettings>(DEFAULT_CANVAS_SETTINGS);
  const [backgroundSettings, setBackgroundSettings] = useState<BackgroundSettings>(
    DEFAULT_BACKGROUND_SETTINGS
  );

  // Simple, warm conversational chat + creative prompt state
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: 'Merhaba, SHALLY Tasarım Stüdyosu\'na hoş geldiniz! Görselinizi veya marka logonuzu birlikte inceleyip renk uyumu, kadraj ve yeni fikirler üzerinde çalışabiliriz. Aklınızdaki fikri aşağıya yazabilirsiniz.',
    },
  ]);
  const [chatInput, setChatInput] = useState<string>('');
  const [isChatLoading, setIsChatLoading] = useState<boolean>(false);

  const [analysis, setAnalysis] = useState<StudioAnalysis | null>(null);
  const [alternatives, setAlternatives] = useState<CreativeAlternative[]>([]);
  const [activeConceptId, setActiveConceptId] = useState<string | null>(null);
  const [blueprint, setBlueprint] = useState<BackgroundBlueprint | null>(null);

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isGeneratingConcepts, setIsGeneratingConcepts] = useState(false);
  const [isGeneratingBlueprint, setIsGeneratingBlueprint] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  useEffect(() => {
    let mounted = true;
    urlToLoadedImage(STARTER_SAMPLES[0].url, `${STARTER_SAMPLES[0].label}.jpg`)
      .then(async (payload) => {
        if (!mounted) return;
        setImagePayload(payload);
        const sampled = await extractLocalPixelPalette(payload.dataUrl);
        if (mounted) setLocalPixelColors(sampled);
      })
      .catch(() => {
        // user can still upload their own image
      });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (!imagePayload) return;
    let cancelled = false;
    renderStudioComposition(imagePayload.dataUrl, canvasSettings)
      .then((outUrl) => {
        if (!cancelled) setComposedDataUrl(outUrl);
      })
      .catch(() => {
        if (!cancelled) setComposedDataUrl(imagePayload.dataUrl);
      });
    return () => {
      cancelled = true;
    };
  }, [imagePayload, canvasSettings]);

  const handleFileUpload = async (file: File) => {
    setErrorBanner(null);
    try {
      const payload = await fileToLoadedImage(file);
      setImagePayload(payload);
      setAnalysis(null);
      setAlternatives([]);
      setActiveConceptId(null);
      setBlueprint(null);
      const sampled = await extractLocalPixelPalette(payload.dataUrl);
      setLocalPixelColors(sampled);
      setChatMessages((prev) => [
        ...prev,
        {
          id: `upload-${Date.now()}`,
          role: 'assistant',
          text: `"${file.name}" görseliniz stüdyoya yüklendi. İsterseniz hemen analiz edebilirim ya da nasıl bir tasarım hayal ettiğinizi bana yazabilirsiniz.`,
        },
      ]);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Seçilen dosya okunamadı.');
    }
  };

  const handleLoadSample = async (url: string, label: string) => {
    setErrorBanner(null);
    try {
      const payload = await urlToLoadedImage(url, `${label}.jpg`);
      setImagePayload(payload);
      setAnalysis(null);
      setAlternatives([]);
      setActiveConceptId(null);
      setBlueprint(null);
      const sampled = await extractLocalPixelPalette(payload.dataUrl);
      setLocalPixelColors(sampled);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Örnek görsel yüklenemedi.');
    }
  };

  const handleSendChat = async (customText?: string) => {
    const textToSend = (customText ?? chatInput).trim();
    if (!textToSend || isChatLoading) return;

    setErrorBanner(null);
    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      text: textToSend,
    };
    const nextHistory = [...chatMessages, userMsg];
    setChatMessages(nextHistory);
    if (!customText) setChatInput('');
    setIsChatLoading(true);

    try {
      const res = await fetch('/api/studio/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: textToSend,
          imageBase64: imagePayload?.base64,
          mimeType: imagePayload?.mimeType,
          history: nextHistory,
          designProfile: profile,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Yanıt alınamadı.');
      }
      setChatMessages((prev) => [
        ...prev,
        {
          id: `assistant-${Date.now()}`,
          role: 'assistant',
          text: data.reply,
        },
      ]);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Sohbet yanıtı alınamadı.');
    } finally {
      setIsChatLoading(false);
    }
  };

  const latestUserIntention =
    [...chatMessages].reverse().find((m) => m.role === 'user')?.text ?? chatInput;

  const handleRunAnalysis = async () => {
    if (!imagePayload) return;
    setErrorBanner(null);
    setIsAnalyzing(true);
    setActiveTab('analysis');

    try {
      const res = await fetch('/api/studio/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: imagePayload.base64,
          mimeType: imagePayload.mimeType,
          creativeIntention: latestUserIntention,
          designProfile: profile,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Görsel analizi başarısız oldu.');
      }
      setAnalysis(data as StudioAnalysis);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Görsel analiz edilemedi.');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleGenerateConcepts = async () => {
    if (!imagePayload) return;
    setErrorBanner(null);
    setIsGeneratingConcepts(true);
    setActiveTab('concepts');

    try {
      const res = await fetch('/api/studio/creative-direction', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: imagePayload.base64,
          mimeType: imagePayload.mimeType,
          creativePrompt: latestUserIntention,
          background: backgroundSettings,
          colors: {
            backdropHex: canvasSettings.backdropHex,
            frameHex: canvasSettings.frameHex,
            accentHex: canvasSettings.accentHex,
          },
          designProfile: profile,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Fikir üretimi başarısız oldu.');
      }
      const generated = Array.isArray(data.alternatives)
        ? (data.alternatives as CreativeAlternative[])
        : [];
      setAlternatives(generated);
      if (generated.length > 0) {
        applyCreativeAlternative(generated[0]);
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Yaratıcı fikirler üretilemedi.');
    } finally {
      setIsGeneratingConcepts(false);
    }
  };

  const handleGenerateBlueprint = async () => {
    if (!imagePayload) return;
    setErrorBanner(null);
    setIsGeneratingBlueprint(true);

    try {
      const res = await fetch('/api/studio/background-blueprint', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: imagePayload.base64,
          mimeType: imagePayload.mimeType,
          stylePreset: backgroundSettings.stylePreset,
          environment: backgroundSettings.environment,
          texture: backgroundSettings.texture,
          customDescription: backgroundSettings.customDescription,
          backdropHex: canvasSettings.backdropHex,
          designProfile: profile,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Arka plan planı oluşturulamadı.');
      }
      setBlueprint(data as BackgroundBlueprint);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Arka plan planı hazırlanamadı.');
    } finally {
      setIsGeneratingBlueprint(false);
    }
  };

  const applyCreativeAlternative = (alt: CreativeAlternative) => {
    setActiveConceptId(alt.id);
    setCanvasSettings((prev) => ({
      ...prev,
      backdropHex: alt.colorApplication.backdropHex,
      frameHex: alt.colorApplication.frameHex,
      accentHex: alt.colorApplication.accentHex,
      gradeMood: alt.colorApplication.gradeMood,
      framePadding: Math.max(prev.framePadding, 24),
      showTypographyOverlay: true,
      headline: alt.typographyOverlay.headline,
      subline: alt.typographyOverlay.subline,
      fontMood: alt.typographyOverlay.fontMood,
      overlayPlacement: alt.typographyOverlay.placement,
      textColorHex: alt.typographyOverlay.textColorHex,
    }));
  };

  const handleDownloadPng = () => {
    if (!composedDataUrl) return;
    const link = document.createElement('a');
    link.href = composedDataUrl;
    const baseName = imagePayload?.name.replace(/\.[^.]+$/, '') || 'shally-tasarim';
    link.download = `${baseName}-shally-kompozisyon.png`;
    link.click();
  };

  const handleSaveProfile = (nextProfile: UserDesignProfile) => {
    setProfile(nextProfile);
    localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(nextProfile));
    setIsProfileOpen(false);
  };

  const handleSkipProfile = () => {
    const skipped: UserDesignProfile = { ...profile, enabled: false };
    setProfile(skipped);
    localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(skipped));
    setIsProfileOpen(false);
  };

  const handleSaveColorToProfile = (hex: string) => {
    if (!profile.enabled) return;
    const nextColors = Array.from(new Set([hex, ...profile.preferredColors])).slice(0, 8);
    const updated = { ...profile, preferredColors: nextColors, updatedAt: new Date().toISOString() };
    setProfile(updated);
    localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(updated));
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F7F7F8] dark:bg-[#09090B] text-zinc-900 dark:text-zinc-100">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        className="sr-only"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) handleFileUpload(file);
          e.target.value = '';
        }}
      />

      {/* Top Bar Contract: Zone 1 Wordmark · Zone 2 4 Nav Links · Zone 3 Primary Action */}
      <header className="sticky top-0 z-30 border-b border-zinc-200 dark:border-zinc-800 bg-white/90 dark:bg-[#09090B]/90 backdrop-blur-md">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-8">
          <a
            href="#studio-stage"
            className="font-display text-lg font-bold tracking-tight text-zinc-900 dark:text-zinc-100 whitespace-nowrap shrink-0"
          >
            SHALLY
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-zinc-600 dark:text-zinc-400">
            <button
              type="button"
              onClick={() => setActiveTab('analysis')}
              className={`hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'analysis' ? 'text-zinc-900 dark:text-zinc-100 underline underline-offset-4' : ''
              }`}
            >
              Analiz
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('background')}
              className={`hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'background' ? 'text-zinc-900 dark:text-zinc-100 underline underline-offset-4' : ''
              }`}
            >
              Arka Plan
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('colors')}
              className={`hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'colors' ? 'text-zinc-900 dark:text-zinc-100 underline underline-offset-4' : ''
              }`}
            >
              Renkler
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('concepts')}
              className={`hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'concepts' ? 'text-zinc-900 dark:text-zinc-100 underline underline-offset-4' : ''
              }`}
            >
              Fikirler
            </button>
          </nav>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
          >
            <Upload className="w-3.5 h-3.5" />
            Görsel Yükle
          </button>
        </div>
      </header>

      {/* Studio Utility Strip */}
      <div className="border-b border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111114]">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-zinc-500 dark:text-zinc-400 mr-1">Örnek Görseller:</span>
            {STARTER_SAMPLES.map((sample) => (
              <button
                key={sample.id}
                type="button"
                onClick={() => handleLoadSample(sample.url, sample.label)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0"
              >
                <ImageIcon className="w-3 h-3 text-zinc-400" />
                {sample.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setIsProfileOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 whitespace-nowrap shrink-0"
            >
              <User className="w-3.5 h-3.5" />
              {profile.enabled
                ? `Profil: ${profile.displayName || 'Aktif'}`
                : 'Tasarım Profili (İsteğe Bağlı)'}
            </button>

            <a
              href="/shally-studio-source.zip"
              download="shally-studio-source.zip"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Projeyi İndir (.zip)
            </a>

            <button
              type="button"
              onClick={() => setIsDark((prev) => !prev)}
              aria-label={isDark ? 'Açık temaya geç' : 'Koyu temaya geç'}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 whitespace-nowrap shrink-0"
            >
              {isDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              {isDark ? 'Açık Tema' : 'Koyu Tema'}
            </button>
          </div>
        </div>
      </div>

      {/* Main Studio Workspace */}
      <main
        id="studio-stage"
        className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start"
      >
        {/* Left/Center Stage */}
        <section className="lg:col-span-7 xl:col-span-8 flex flex-col gap-5">
          {errorBanner && (
            <div
              role="alert"
              className="p-3.5 rounded-xl border border-red-300 dark:border-red-900/70 bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-200 text-xs flex items-start gap-2.5"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="flex-1">{errorBanner}</div>
              <button
                type="button"
                onClick={() => setErrorBanner(null)}
                className="text-xs font-medium underline shrink-0"
              >
                Kapat
              </button>
            </div>
          )}

          {/* Drag-and-Drop Stage + Before/After Comparison */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              const file = e.dataTransfer.files?.[0];
              if (file) handleFileUpload(file);
            }}
            className={`p-4 sm:p-5 rounded-2xl border transition-colors bg-white dark:bg-[#131316] ${
              isDragging
                ? 'border-blue-600 ring-2 ring-blue-600/20'
                : 'border-zinc-200 dark:border-zinc-800'
            }`}
          >
            {imagePayload ? (
              <BeforeAfterCompare
                originalUrl={imagePayload.dataUrl}
                composedUrl={composedDataUrl}
                imageName={imagePayload.name}
                dimensions={{ width: imagePayload.width, height: imagePayload.height }}
                onDownload={handleDownloadPng}
                onResetStyles={() => {
                  setCanvasSettings(DEFAULT_CANVAS_SETTINGS);
                  setActiveConceptId(null);
                }}
              />
            ) : (
              <div className="h-[420px] rounded-xl border border-dashed border-zinc-300 dark:border-zinc-700 flex flex-col items-center justify-center text-center p-6 gap-3">
                <Upload className="w-7 h-7 text-zinc-400" />
                <div>
                  <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    Görselinizi buraya bırakın veya seçin
                  </p>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
                    10 MB boyutuna kadar PNG, JPG ve WebP desteklenir
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white"
                >
                  Görsel Seç
                </button>
              </div>
            )}
          </div>

          {/* Simple & Warm SHALLY Sohbet Kutusu */}
          <div className="p-4 sm:p-5 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131316] flex flex-col gap-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <MessageCircle className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  SHALLY ile Sohbet Et
                </h2>
              </div>
              <span className="text-xs text-zinc-500 dark:text-zinc-400">
                Sorularınızı sade bir dille yazın, birlikte tasarlayalım
              </span>
            </div>

            {/* Warm Message Feed */}
            <div className="max-h-56 overflow-y-auto flex flex-col gap-2.5 pr-1">
              {chatMessages.map((msg) => (
                <div
                  key={msg.id}
                  className={`px-3.5 py-2.5 rounded-xl text-xs sm:text-sm leading-relaxed ${
                    msg.role === 'assistant'
                      ? 'bg-zinc-100 dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200 self-start max-w-[92%]'
                      : 'bg-blue-600 text-white self-end max-w-[85%]'
                  }`}
                >
                  {msg.text}
                </div>
              ))}
              {isChatLoading && (
                <div className="px-3.5 py-2.5 rounded-xl bg-zinc-100 dark:bg-zinc-900 text-zinc-500 dark:text-zinc-400 text-xs self-start inline-flex items-center gap-2">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  SHALLY düşünüyor...
                </div>
              )}
            </div>

            {/* Quick Interactive Conversation Starters */}
            <div className="flex flex-wrap gap-1.5">
              {QUICK_CHAT_SUGGESTIONS.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  onClick={() => handleSendChat(suggestion)}
                  disabled={isChatLoading}
                  className="px-2.5 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors disabled:opacity-50 text-left"
                >
                  {suggestion}
                </button>
              ))}
            </div>

            {/* Simple Input + Action Buttons */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSendChat();
              }}
              className="flex flex-col sm:flex-row gap-2"
            >
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="SHALLY'ye merhaba deyin veya ne yapmak istediğinizi yazın..."
                className="flex-1 px-3.5 py-2.5 text-sm rounded-xl border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
              <button
                type="submit"
                disabled={!chatInput.trim() || isChatLoading}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-medium rounded-xl bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 hover:opacity-90 disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                <Send className="w-3.5 h-3.5" />
                Gönder
              </button>
            </form>

            {/* Direct Studio Actions */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-zinc-200 dark:border-zinc-800">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleRunAnalysis}
                  disabled={!imagePayload || isAnalyzing}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-50 whitespace-nowrap"
                >
                  {isAnalyzing ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      İnceleniyor...
                    </>
                  ) : (
                    'Görseli Analiz Et'
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleGenerateConcepts}
                  disabled={!imagePayload || isGeneratingConcepts}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50 whitespace-nowrap"
                >
                  {isGeneratingConcepts ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Üretiliyor...
                    </>
                  ) : alternatives.length > 0 ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5" />
                      Fikirleri Yenile
                    </>
                  ) : (
                    <>
                      <Wand2 className="w-3.5 h-3.5" />
                      3 Yaratıcı Fikir Üret
                    </>
                  )}
                </button>
              </div>

              <button
                type="button"
                disabled
                aria-disabled="true"
                title="Piksel tabanlı yapay zeka görsel üretimi Settings > Secrets üzerinden ücretli API anahtarı bağlanana kadar kapalıdır."
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-100 dark:bg-zinc-800/80 text-zinc-500 dark:text-zinc-400 cursor-not-allowed whitespace-nowrap"
              >
                <Lock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                Piksel Görsel Üret (Ücretli API Gerekli)
              </button>
            </div>
          </div>

          {/* Typography Lockup Controls */}
          <div className="p-4 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131316] flex flex-col gap-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                <TypeIcon className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400" />
                Tuval Üzeri Başlık ve Tipografi
              </div>
              <button
                type="button"
                onClick={() =>
                  setCanvasSettings((prev) => ({
                    ...prev,
                    showTypographyOverlay: !prev.showTypographyOverlay,
                  }))
                }
                className={`px-3 py-1 text-xs font-medium rounded-md border transition-colors ${
                  canvasSettings.showTypographyOverlay
                    ? 'border-blue-600 bg-blue-600/10 text-blue-700 dark:text-blue-300'
                    : 'border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-400'
                }`}
              >
                {canvasSettings.showTypographyOverlay ? 'Başlık Açık' : 'Başlık Ekle'}
              </button>
            </div>

            {canvasSettings.showTypographyOverlay && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
                <input
                  type="text"
                  value={canvasSettings.headline}
                  onChange={(e) =>
                    setCanvasSettings((prev) => ({ ...prev, headline: e.target.value }))
                  }
                  placeholder="Ana Başlık (ör. Sade Güç)"
                  className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                />
                <input
                  type="text"
                  value={canvasSettings.subline}
                  onChange={(e) =>
                    setCanvasSettings((prev) => ({ ...prev, subline: e.target.value }))
                  }
                  placeholder="Alt Başlık (ör. Yeni Marka Kimliği)"
                  className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                />
                <select
                  value={canvasSettings.fontMood}
                  onChange={(e) =>
                    setCanvasSettings((prev) => ({
                      ...prev,
                      fontMood: e.target.value as CanvasStyleSettings['fontMood'],
                    }))
                  }
                  className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                >
                  <option value="architectural">Mimari Sans</option>
                  <option value="editorial">Editoryal Serif</option>
                  <option value="minimal">Minimal Grotesk</option>
                </select>
                <select
                  value={canvasSettings.overlayPlacement}
                  onChange={(e) =>
                    setCanvasSettings((prev) => ({
                      ...prev,
                      overlayPlacement: e.target.value as CanvasStyleSettings['overlayPlacement'],
                    }))
                  }
                  className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                >
                  <option value="bottom-left">Sol Alt</option>
                  <option value="bottom-center">Alt Orta</option>
                  <option value="top-left">Sol Üst</option>
                </select>
              </div>
            )}
          </div>
        </section>

        {/* Right Inspector Sidebar */}
        <aside className="lg:col-span-5 xl:col-span-4 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#131316] p-4 sm:p-5 flex flex-col gap-5">
          <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-zinc-100 dark:bg-zinc-900 border border-zinc-200/70 dark:border-zinc-800">
            {(
              [
                { id: 'analysis', label: 'Analiz' },
                { id: 'background', label: 'Arka Plan' },
                { id: 'colors', label: 'Renkler' },
                { id: 'concepts', label: 'Fikirler' },
              ] as { id: StudioTab; label: string }[]
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`py-2 px-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap truncate ${
                  activeTab === tab.id
                    ? 'bg-white dark:bg-[#1C1C21] text-zinc-900 dark:text-zinc-100 shadow-xs'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {activeTab === 'analysis' && (
            <AnalysisPanel
              analysis={analysis}
              isAnalyzing={isAnalyzing}
              onRunAnalysis={handleRunAnalysis}
            />
          )}

          {activeTab === 'background' && (
            <BackgroundEditorPanel
              backgroundSettings={backgroundSettings}
              onChangeBackground={(next) =>
                setBackgroundSettings((prev) => ({ ...prev, ...next }))
              }
              blueprint={blueprint}
              isGeneratingBlueprint={isGeneratingBlueprint}
              onGenerateBlueprint={handleGenerateBlueprint}
              onApplyBlueprintColors={(backdropHex, accentHex) =>
                setCanvasSettings((prev) => ({
                  ...prev,
                  backdropHex,
                  accentHex,
                  framePadding: Math.max(prev.framePadding, 24),
                }))
              }
              canvasSettings={canvasSettings}
            />
          )}

          {activeTab === 'colors' && (
            <ColorControlPanel
              settings={canvasSettings}
              onChange={(next) => setCanvasSettings((prev) => ({ ...prev, ...next }))}
              extractedPalette={analysis?.extractedPalette ?? []}
              localPixelColors={localPixelColors}
              recommendedPalettes={analysis?.recommendedPalettes ?? []}
              onSaveColorToProfile={handleSaveColorToProfile}
              profileEnabled={profile.enabled}
            />
          )}

          {activeTab === 'concepts' && (
            <CreativeConceptsPanel
              alternatives={alternatives}
              activeConceptId={activeConceptId}
              isGenerating={isGeneratingConcepts}
              onGenerate={handleGenerateConcepts}
              onApplyAlternative={applyCreativeAlternative}
            />
          )}
        </aside>
      </main>

      <DesignProfileModal
        isOpen={isProfileOpen}
        profile={profile}
        currentAnalysis={analysis}
        onSave={handleSaveProfile}
        onSkip={handleSkipProfile}
        onClose={() => setIsProfileOpen(false)}
      />
    </div>
  );
}
