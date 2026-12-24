import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  addDoc,
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  where
} from 'firebase/firestore';
import {
  AlertCircle,
  BadgeCheck,
  CheckCircle2,
  Download,
  MessageSquarePlus,
  Send,
  Star
} from 'lucide-react';
import { db } from '../lib/firebase';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { CustomerReview } from '../types/portal';

const ANIMATION_DURATION_MS = 1800;

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function formatReviewDate(createdAt: unknown, lang: 'en' | 'sw'): string {
  if (!createdAt) return lang === 'sw' ? 'Sasa hivi' : 'Just now';
  try {
    let date: Date | null = null;
    if (
      typeof createdAt === 'object' &&
      createdAt !== null &&
      'toDate' in createdAt &&
      typeof (createdAt as { toDate: () => Date }).toDate === 'function'
    ) {
      date = (createdAt as { toDate: () => Date }).toDate();
    } else if (createdAt instanceof Date) {
      date = createdAt;
    } else if (typeof createdAt === 'string' || typeof createdAt === 'number') {
      const parsed = new Date(createdAt);
      if (!Number.isNaN(parsed.getTime())) date = parsed;
    }
    if (!date) return lang === 'sw' ? 'Sasa hivi' : 'Just now';
    return new Intl.DateTimeFormat(lang === 'sw' ? 'sw-TZ' : 'en-US', {
      day: 'numeric',
      month: 'short',
      year: 'numeric'
    }).format(date);
  } catch {
    return '';
  }
}

function getTimestampMs(createdAt: unknown): number {
  if (
    typeof createdAt === 'object' &&
    createdAt !== null &&
    'toMillis' in createdAt &&
    typeof (createdAt as { toMillis: () => number }).toMillis === 'function'
  ) {
    return (createdAt as { toMillis: () => number }).toMillis();
  }
  return Date.now();
}

function formatDownloadNumber(value: number): string {
  const rounded = Math.max(0, Math.round(value));
  if (rounded >= 1_000_000) {
    return `${(rounded / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  }
  return rounded.toLocaleString();
}

/**
 * Renders 5 stars with exact visual fill matching `rating` (0 to 5).
 * Supports fractional fill for average rating and exact integer stars for review cards.
 */
function StarRatingDisplay({
  rating,
  size = 'sm',
  label
}: {
  rating: number;
  size?: 'sm' | 'md';
  label: string;
}) {
  const cls = size === 'md' ? 'w-5 h-5' : 'w-3.5 h-3.5';
  const clamped = Math.max(0, Math.min(5, rating));

  return (
    <div
      className="inline-flex items-center gap-0.5"
      role="img"
      aria-label={label}
    >
      {Array.from({ length: 5 }).map((_, idx) => {
        const fillPct = Math.max(0, Math.min(100, (clamped - idx) * 100));
        return (
          <span key={idx} className={`relative inline-block ${cls}`}>
            <Star
              className={`${cls} text-slate-300 dark:text-[#2A4E7A]`}
              strokeWidth={1.6}
            />
            {fillPct > 0 && (
              <span
                className="absolute inset-0 overflow-hidden"
                style={{ width: `${fillPct}%` }}
              >
                <Star
                  className={`${cls} fill-[#EAB308] text-[#EAB308]`}
                  strokeWidth={1.6}
                />
              </span>
            )}
          </span>
        );
      })}
    </div>
  );
}

const RATING_LABELS_EN = ['', 'Poor', 'Fair', 'Good', 'Very Good', 'Excellent'];
const RATING_LABELS_SW = ['', 'Mbaya', 'Wastani', 'Nzuri', 'Nzuri Sana', 'Bora Sana'];

export function TrustedByProfessionals() {
  const { lang } = useLanguage();
  const { authReady } = useAuth();
  const sectionRef = useRef<HTMLElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const formSectionRef = useRef<HTMLDivElement>(null);
  const hasAnimatedOnceRef = useRef(false);

  const [downloads, setDownloads] = useState<number>(0);
  const [statsLoading, setStatsLoading] = useState(true);
  const [reviews, setReviews] = useState<CustomerReview[]>([]);
  const [reviewsLoading, setReviewsLoading] = useState(true);
  const [inView, setInView] = useState(false);

  const [displayValues, setDisplayValues] = useState({
    downloads: 0,
    rating: 0,
    reviewsCount: 0
  });

  // Review submission form state (starts at 0 — never defaults to 5!)
  const [formResetKey, setFormResetKey] = useState(0);
  const [selectedRating, setSelectedRating] = useState<number>(0);
  const [hoverRating, setHoverRating] = useState<number>(0);
  const [customerName, setCustomerName] = useState('');
  const [role, setRole] = useState('');
  const [location, setLocation] = useState('');
  const [comment, setComment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);

  // Live subscription to exact APK downloads counter at stats/global
  useEffect(() => {
    if (!authReady) return;

    const unsubscribe = onSnapshot(
      doc(db, 'stats', 'global'),
      (snap) => {
        if (snap.exists()) {
          const val = Number(snap.data()?.downloads);
          setDownloads(Number.isFinite(val) && val >= 0 ? Math.floor(val) : 0);
        } else {
          setDownloads(0);
        }
        setStatsLoading(false);
      },
      (err) => {
        console.warn('Global download count subscription skipped:', err);
        setDownloads(0);
        setStatsLoading(false);
      }
    );

    return () => unsubscribe();
  }, [authReady]);

  // Live subscription to real published customer reviews in Firestore
  useEffect(() => {
    if (!authReady) return;

    const reviewsQuery = query(
      collection(db, 'reviews'),
      where('status', '==', 'published'),
      limit(100)
    );

    const unsubscribe = onSnapshot(
      reviewsQuery,
      (snap) => {
        const fetched: CustomerReview[] = snap.docs
          .map((d): CustomerReview => {
            const raw = d.data() as Record<string, unknown>;
            const rawRating = Number(raw.rating);
            const safeRating =
              Number.isInteger(rawRating) && rawRating >= 1 && rawRating <= 5
                ? rawRating
                : 0;
            return {
              id: d.id,
              customerName: String(raw.customerName ?? ''),
              role: String(raw.role ?? ''),
              location: String(raw.location ?? ''),
              rating: safeRating,
              comment: String(raw.comment ?? ''),
              language: raw.language === 'sw' ? 'sw' : 'en',
              status: raw.status === 'hidden' ? 'hidden' : 'published',
              createdAt: raw.createdAt
            };
          })
          .filter((r) => r.rating >= 1 && r.rating <= 5 && r.customerName && r.comment)
          .sort((a, b) => getTimestampMs(b.createdAt) - getTimestampMs(a.createdAt));

        setReviews(fetched);
        setReviewsLoading(false);
      },
      (err) => {
        console.warn('Reviews subscription skipped:', err);
        setReviews([]);
        setReviewsLoading(false);
      }
    );

    return () => unsubscribe();
  }, [authReady]);

  // Compute exact real rating average, review count, and star distribution
  const { reviewsCount, averageRating, breakdown } = useMemo(() => {
    const count = reviews.length;
    if (count === 0) {
      return {
        reviewsCount: 0,
        averageRating: 0,
        breakdown: [5, 4, 3, 2, 1].map((stars) => ({
          stars,
          count: 0,
          pct: 0
        }))
      };
    }

    const totalScore = reviews.reduce((acc, item) => acc + item.rating, 0);
    const avg = Math.round((totalScore / count) * 10) / 10;

    const counts: Record<number, number> = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
    for (const item of reviews) {
      counts[item.rating] = (counts[item.rating] ?? 0) + 1;
    }

    return {
      reviewsCount: count,
      averageRating: avg,
      breakdown: [5, 4, 3, 2, 1].map((stars) => {
        const starCount = counts[stars] ?? 0;
        const pct = Math.round((starCount / count) * 100);
        return { stars, count: starCount, pct };
      })
    };
  }, [reviews]);

  // Observe when section enters viewport
  useEffect(() => {
    const el = sectionRef.current;
    if (!el) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { threshold: 0.15 }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const isLoading = statsLoading || reviewsLoading;

  // Animate real numbers from 0 once in view & loaded; update immediately when live data changes afterward
  useEffect(() => {
    if (!inView || isLoading) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReducedMotion || hasAnimatedOnceRef.current) {
      setDisplayValues({
        downloads,
        rating: averageRating,
        reviewsCount
      });
      hasAnimatedOnceRef.current = true;
      return;
    }

    hasAnimatedOnceRef.current = true;

    // If all real values are zero, display 0 immediately with no empty spin
    if (downloads === 0 && averageRating === 0 && reviewsCount === 0) {
      setDisplayValues({ downloads: 0, rating: 0, reviewsCount: 0 });
      return;
    }

    let rafId = 0;
    const startTime = performance.now();

    const step = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(elapsed / ANIMATION_DURATION_MS, 1);
      const eased = 1 - Math.pow(1 - progress, 3);

      setDisplayValues({
        downloads: downloads * eased,
        rating: averageRating * eased,
        reviewsCount: reviewsCount * eased
      });

      if (progress < 1) {
        rafId = requestAnimationFrame(step);
      } else {
        setDisplayValues({
          downloads,
          rating: averageRating,
          reviewsCount
        });
      }
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [inView, isLoading, downloads, averageRating, reviewsCount]);

  const scrollToForm = () => {
    formSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setTimeout(() => nameInputRef.current?.focus(), 350);
  };

  const handleReviewSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setFormSuccess(null);

    const trimmedName = customerName.trim();
    const trimmedRole = role.trim();
    const trimmedLocation = location.trim();
    const trimmedComment = comment.trim();

    if (selectedRating < 1 || selectedRating > 5) {
      setFormError(
        lang === 'sw'
          ? 'Tafadhali chagua idadi ya nyota (1 hadi 5) kabla ya kutuma maoni.'
          : 'Please select a star rating (1 to 5) before submitting your review.'
      );
      return;
    }
    if (trimmedName.length < 2 || trimmedName.length > 80) {
      setFormError(
        lang === 'sw'
          ? 'Tafadhali weka jina lako (herufi 2 hadi 80).'
          : 'Please enter your name (2 to 80 characters).'
      );
      return;
    }
    if (trimmedRole.length > 80 || trimmedLocation.length > 80) {
      setFormError(
        lang === 'sw'
          ? 'Kazi au eneo lina herufi nyingi mno (mwisho 80).'
          : 'Role or location must be 80 characters or fewer.'
      );
      return;
    }
    if (trimmedComment.length < 5 || trimmedComment.length > 1000) {
      setFormError(
        lang === 'sw'
          ? 'Maoni yako yanapaswa kuwa na angalau herufi 5 (mwisho 1000).'
          : 'Please write a comment between 5 and 1000 characters.'
      );
      return;
    }

    setSubmitting(true);
    try {
      await addDoc(collection(db, 'reviews'), {
        customerName: trimmedName,
        role: trimmedRole,
        location: trimmedLocation,
        rating: Math.trunc(selectedRating),
        comment: trimmedComment,
        language: lang,
        status: 'published',
        createdAt: serverTimestamp()
      });

      // Fully clear form state, DOM inputs, autofill values, and active focus
      setSelectedRating(0);
      setHoverRating(0);
      setCustomerName('');
      setRole('');
      setLocation('');
      setComment('');
      formRef.current?.reset();
      setFormResetKey((prev) => prev + 1);
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      setFormSuccess(
        lang === 'sw'
          ? 'Asante! Maoni na rating yako vimehifadhiwa. Sehemu ya kujaza iko wazi kwa maoni mengine.'
          : 'Thank you! Your review and rating have been saved. The form is cleared and ready for another review.'
      );
    } catch (err) {
      console.error('Review submit failed:', err);
      setFormError(
        lang === 'sw'
          ? 'Imeshindwa kuhifadhi maoni yako kwa sasa. Hakikisha una intaneti kisha jaribu tena.'
          : 'Unable to save your review right now. Please check your connection and try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const activeStarPreview = hoverRating || selectedRating;
  const ratingLabels = lang === 'sw' ? RATING_LABELS_SW : RATING_LABELS_EN;

  const copy =
    lang === 'sw'
      ? {
          heading: 'Inaaminiwa na Wataalamu',
          subtitle:
            'Takwimu halisi za APK zilizopakuliwa na maoni ya moja kwa moja kutoka kwa watumiaji wetu kwenye Firebase.',
          writeReviewBtn: 'Toa Maoni & Rating',
          downloadsLabel: 'Jumla ya Downloads',
          downloadsEmpty: 'Hakuna download zilizorekodiwa bado',
          downloadsActive: 'Idadi halisi ya vipakuo vya Customer APK',
          ratingLabel: 'Wastani wa Rating',
          ratingOutOf: 'kati ya 5',
          ratingEmpty: 'Hakuna rating bado',
          ratingCaption: (n: number) =>
            n === 1
              ? 'Kutokana na maoni 1 halisi'
              : `Kutokana na maoni ${n.toLocaleString()} halisi`,
          reviewsLabel: 'Jumla ya Maoni',
          reviewsEmpty: 'Hakuna maoni bado — kuwa wa kwanza!',
          reviewsActive: 'Maoni halisi yaliyotumwa na watumiaji',
          verifiedLabel: 'Data Halisi ya Firebase',
          reviewsSectionTitle: 'Maoni ya Wateja',
          noReviewsTitle: 'Hakuna maoni ya wateja bado',
          noReviewsDesc:
            'Kuwa wa kwanza kushiriki uzoefu wako na kuweka nyota zako (1 hadi 5) hapa chini.',
          formTitle: 'Toa Maoni Yako na Rating',
          formSubtitle:
            'Chagua idadi halisi ya nyota na uandike uzoefu wako. Maoni yako yanaonekana moja kwa moja.',
          starLabel: 'Chagua Rating (Nyota 1–5) *',
          starUnselected: 'Bonyeza nyota kuchagua (1–5)',
          nameLabel: 'Jina Lako *',
          namePlaceholder: 'Mfano: Juma Hassan',
          roleLabel: 'Kazi / Biashara (Hiari)',
          rolePlaceholder: 'Mfano: Fundi Umeme',
          locationLabel: 'Mji / Mkoa (Hiari)',
          locationPlaceholder: 'Mfano: Morogoro',
          commentLabel: 'Maoni Yako *',
          commentPlaceholder: 'Andika uzoefu wako wa kutumia FundiQuotations...',
          submitBtn: 'Tuma Maoni',
          submittingBtn: 'Inatuma...'
        }
      : {
          heading: 'Trusted by Professionals',
          subtitle:
            'Live Customer APK download counts and genuine customer ratings fetched directly from Firebase.',
          writeReviewBtn: 'Write a Review',
          downloadsLabel: 'Total Downloads',
          downloadsEmpty: 'No downloads recorded yet',
          downloadsActive: 'Exact verified Customer APK downloads',
          ratingLabel: 'Average Rating',
          ratingOutOf: 'out of 5',
          ratingEmpty: 'No ratings yet',
          ratingCaption: (n: number) =>
            n === 1
              ? 'Based on 1 real customer review'
              : `Based on ${n.toLocaleString()} real customer reviews`,
          reviewsLabel: 'Total Reviews',
          reviewsEmpty: 'No reviews yet — be the first!',
          reviewsActive: 'Genuine reviews submitted by users',
          verifiedLabel: 'Live Firebase Data',
          reviewsSectionTitle: 'Customer Reviews',
          noReviewsTitle: 'No customer reviews yet',
          noReviewsDesc:
            'Be the first to share your real experience and select your rating (1 to 5 stars) below.',
          formTitle: 'Leave a Review & Rating',
          formSubtitle:
            'Select your exact star rating and share your honest feedback. Reviews appear live right away.',
          starLabel: 'Your Rating (1–5 Stars) *',
          starUnselected: 'Click a star to rate (1–5)',
          nameLabel: 'Your Name *',
          namePlaceholder: 'e.g. Juma Hassan',
          roleLabel: 'Trade / Role (Optional)',
          rolePlaceholder: 'e.g. Electrical Contractor',
          locationLabel: 'City / Region (Optional)',
          locationPlaceholder: 'e.g. Morogoro',
          commentLabel: 'Your Review *',
          commentPlaceholder: 'Share how you use FundiQuotations in your work...',
          submitBtn: 'Submit Review',
          submittingBtn: 'Submitting...'
        };

  return (
    <section
      ref={sectionRef}
      aria-labelledby="trusted-by-professionals-heading"
      className="relative overflow-hidden py-16 lg:py-24 bg-[#F4F6F9] dark:bg-[#071426] border-b border-slate-200 dark:border-[#163A66]"
    >
      {/* Subtle blueprint grid backdrop */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-40 dark:opacity-20 [background-image:linear-gradient(to_right,rgba(148,163,184,0.18)_1px,transparent_1px),linear-gradient(to_bottom,rgba(148,163,184,0.18)_1px,transparent_1px)] [background-size:48px_48px]"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-28 left-1/2 -translate-x-1/2 w-[44rem] h-[22rem] rounded-full bg-cyan-400/10 dark:bg-cyan-400/10 blur-3xl"
      />

      <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Heading */}
        <div className="text-center max-w-2xl mx-auto">
          <h2
            id="trusted-by-professionals-heading"
            className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-[#0B1F3A] dark:text-white text-balance"
          >
            {copy.heading}
          </h2>
          <p className="mt-3 text-base text-slate-600 dark:text-slate-300 leading-relaxed">
            {copy.subtitle}
          </p>
          <div className="mt-5">
            <button
              type="button"
              onClick={scrollToForm}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-[#0B1F3A] bg-[#EAB308] hover:bg-[#D99B16] rounded-lg transition-colors cursor-pointer"
            >
              <MessageSquarePlus className="w-4 h-4" />
              <span>{copy.writeReviewBtn}</span>
            </button>
          </div>
        </div>

        {/* 3 Real Statistic Cards in a Row */}
        <div className="mt-12 grid grid-cols-1 md:grid-cols-3 gap-6">
          {/* Downloads Card */}
          <div className="group relative rounded-2xl p-7 bg-[#FFFFFF] dark:bg-[#0F294A] border border-slate-200 dark:border-cyan-400/40 shadow-sm dark:shadow-[0_0_32px_-14px_rgba(34,211,238,0.5)]">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-sm font-semibold text-slate-600 dark:text-slate-300">
                  {copy.downloadsLabel}
                </p>
                {statsLoading ? (
                  <div
                    aria-label="Loading downloads"
                    className="mt-4 h-11 w-28 rounded-lg bg-slate-200 dark:bg-[#163A66] animate-pulse"
                  />
                ) : (
                  <p className="mt-3 font-display text-4xl lg:text-[2.75rem] font-extrabold tracking-tight text-[#0B1F3A] dark:text-white tabular-nums leading-none">
                    {formatDownloadNumber(displayValues.downloads)}
                  </p>
                )}
              </div>
              <div className="w-12 h-12 rounded-xl bg-cyan-50 dark:bg-cyan-500/15 border border-cyan-200/70 dark:border-cyan-400/25 flex items-center justify-center shrink-0">
                <Download className="w-6 h-6 text-cyan-600 dark:text-cyan-300" />
              </div>
            </div>
            <p className="mt-5 text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
              {statsLoading
                ? '...'
                : downloads === 0
                  ? copy.downloadsEmpty
                  : copy.downloadsActive}
            </p>
          </div>

          {/* Rating Card */}
          <div className="group relative rounded-2xl p-7 bg-[#FFFFFF] dark:bg-[#0F294A] border border-slate-200 dark:border-amber-400/40 shadow-sm dark:shadow-[0_0_32px_-14px_rgba(250,204,21,0.45)]">
            <p className="text-sm font-semibold text-slate-600 dark:text-slate-300">
              {copy.ratingLabel}
            </p>

            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
              {reviewsLoading ? (
                <div
                  aria-label="Loading rating"
                  className="h-11 w-24 rounded-lg bg-slate-200 dark:bg-[#163A66] animate-pulse"
                />
              ) : (
                <p className="font-display text-4xl lg:text-[2.75rem] font-extrabold tracking-tight text-[#0B1F3A] dark:text-white tabular-nums leading-none">
                  {displayValues.rating.toFixed(1)}
                  <span className="text-xl font-bold text-slate-400 dark:text-slate-400 ml-0.5">
                    /5
                  </span>
                </p>
              )}
              <div className="flex flex-col gap-1">
                <StarRatingDisplay
                  rating={reviewsLoading ? 0 : averageRating}
                  size="md"
                  label={`${averageRating.toFixed(1)} ${copy.ratingOutOf}`}
                />
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                  {reviewsLoading
                    ? '...'
                    : reviewsCount === 0
                      ? copy.ratingEmpty
                      : copy.ratingCaption(reviewsCount)}
                </span>
              </div>
            </div>

            {/* Real Star Distribution Bars calculated strictly from Firestore reviews */}
            <div className="mt-5 space-y-1.5" aria-hidden="true">
              {breakdown.map((row) => (
                <div key={row.stars} className="flex items-center gap-2 text-xs">
                  <span className="w-7 text-slate-500 dark:text-slate-400 font-medium tabular-nums shrink-0">
                    {row.stars}★
                  </span>
                  <div className="flex-1 h-1.5 rounded-full bg-slate-200 dark:bg-[#163A66] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#EAB308] transition-[width] duration-700 ease-out"
                      style={{ width: inView && !reviewsLoading ? `${row.pct}%` : '0%' }}
                    />
                  </div>
                  <span className="w-10 text-right text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                    {row.pct}%
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Reviews Card */}
          <div className="group relative rounded-2xl p-7 bg-[#FFFFFF] dark:bg-[#0F294A] border border-slate-200 dark:border-indigo-400/40 shadow-sm dark:shadow-[0_0_32px_-14px_rgba(129,140,248,0.5)]">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-sm font-semibold text-slate-600 dark:text-slate-300">
                  {copy.reviewsLabel}
                </p>
                {reviewsLoading ? (
                  <div
                    aria-label="Loading reviews count"
                    className="mt-4 h-11 w-24 rounded-lg bg-slate-200 dark:bg-[#163A66] animate-pulse"
                  />
                ) : (
                  <p className="mt-3 font-display text-4xl lg:text-[2.75rem] font-extrabold tracking-tight text-[#0B1F3A] dark:text-white tabular-nums leading-none">
                    {Math.round(displayValues.reviewsCount).toLocaleString()}
                  </p>
                )}
              </div>
              <div className="w-12 h-12 rounded-xl bg-indigo-50 dark:bg-indigo-500/15 border border-indigo-200/70 dark:border-indigo-400/25 flex items-center justify-center shrink-0">
                <BadgeCheck className="w-6 h-6 text-indigo-600 dark:text-indigo-300" />
              </div>
            </div>

            <div className="mt-5 flex items-center gap-1.5 text-sm font-medium text-emerald-700 dark:text-emerald-400">
              <BadgeCheck className="w-4 h-4 shrink-0" />
              <span>{copy.verifiedLabel}</span>
            </div>
            <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
              {reviewsLoading
                ? '...'
                : reviewsCount === 0
                  ? copy.reviewsEmpty
                  : copy.reviewsActive}
            </p>
          </div>
        </div>

        {/* Real Customer Reviews List */}
        <div className="mt-12">
          <h3 className="font-display text-xl font-bold text-[#0B1F3A] dark:text-white">
            {copy.reviewsSectionTitle}
          </h3>

          {reviewsLoading ? (
            <div className="mt-5 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {Array.from({ length: 3 }).map((_, idx) => (
                <div
                  key={idx}
                  className="h-44 rounded-2xl p-6 bg-[#FFFFFF] dark:bg-[#0F294A] border border-slate-200 dark:border-[#1E4473] animate-pulse"
                />
              ))}
            </div>
          ) : reviews.length === 0 ? (
            <div className="mt-5 rounded-2xl p-8 bg-[#FFFFFF] dark:bg-[#0F294A] border border-dashed border-slate-300 dark:border-[#244B7A] text-center">
              <Star className="w-8 h-8 text-slate-300 dark:text-[#3B6998] mx-auto" />
              <p className="mt-3 font-display text-base font-bold text-[#0B1F3A] dark:text-white">
                {copy.noReviewsTitle}
              </p>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-300 max-w-md mx-auto">
                {copy.noReviewsDesc}
              </p>
            </div>
          ) : (
            <div className="mt-5 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {reviews.map((review) => {
                const dateLabel = formatReviewDate(review.createdAt, lang);
                const metaParts = [review.location, dateLabel].filter(Boolean).join(' · ');

                return (
                  <article
                    key={review.id}
                    className="flex flex-col h-full rounded-2xl p-6 bg-[#FFFFFF] dark:bg-[#0F294A] border border-slate-200 dark:border-[#1E4473] shadow-sm"
                  >
                    <div className="flex items-center gap-3.5">
                      <div
                        aria-hidden="true"
                        className="w-12 h-12 rounded-full bg-[#163A66] text-[#FACC15] flex items-center justify-center font-display text-sm font-bold shrink-0 ring-2 ring-slate-200 dark:ring-[#244B7A]"
                      >
                        {getInitials(review.customerName)}
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-[#0B1F3A] dark:text-white truncate">
                          {review.customerName}
                          {review.role ? (
                            <span className="font-normal text-slate-500 dark:text-slate-400">
                              {' '}
                              · {review.role}
                            </span>
                          ) : null}
                        </p>
                        <div className="mt-1 flex items-center gap-2">
                          <StarRatingDisplay
                            rating={review.rating}
                            size="sm"
                            label={`${review.rating} out of 5 stars`}
                          />
                          <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                            {review.rating}/5
                          </span>
                        </div>
                      </div>
                    </div>

                    <p className="mt-4 text-sm text-slate-600 dark:text-slate-300 leading-relaxed flex-1 whitespace-pre-line">
                      “{review.comment}”
                    </p>

                    {metaParts && (
                      <p className="mt-4 pt-3 border-t border-slate-100 dark:border-[#1E4473] text-xs text-slate-500 dark:text-slate-400">
                        {metaParts}
                      </p>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>

        {/* Customer Review & Star Rating Submission Form */}
        <div
          ref={formSectionRef}
          id="write-review"
          className="mt-12 rounded-2xl p-6 sm:p-8 bg-[#FFFFFF] dark:bg-[#0F294A] border border-slate-200 dark:border-[#1E4473] shadow-sm"
        >
          <div className="max-w-2xl">
            <h3 className="font-display text-xl sm:text-2xl font-bold text-[#0B1F3A] dark:text-white">
              {copy.formTitle}
            </h3>
            <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-300">
              {copy.formSubtitle}
            </p>
          </div>

          <form
            key={formResetKey}
            ref={formRef}
            onSubmit={handleReviewSubmit}
            className="mt-6 space-y-5"
            autoComplete="off"
            noValidate
          >
            {/* Interactive 1-5 Star Selector */}
            <div>
              <span className="block text-sm font-semibold text-[#0B1F3A] dark:text-slate-200 mb-2">
                {copy.starLabel}
              </span>
              <div className="flex flex-wrap items-center gap-3">
                <div
                  className="inline-flex items-center gap-1.5"
                  role="radiogroup"
                  aria-label={copy.starLabel}
                  onMouseLeave={() => setHoverRating(0)}
                >
                  {[1, 2, 3, 4, 5].map((starValue) => {
                    const isActive = starValue <= activeStarPreview;
                    return (
                      <button
                        key={starValue}
                        type="button"
                        role="radio"
                        aria-checked={selectedRating === starValue}
                        aria-label={`${starValue} ${starValue === 1 ? 'star' : 'stars'}`}
                        onMouseEnter={() => setHoverRating(starValue)}
                        onClick={() => {
                          setSelectedRating(starValue);
                          setFormError(null);
                          setFormSuccess(null);
                        }}
                        className="p-1 rounded-md focus-visible:outline-2 focus-visible:outline-[#EAB308] cursor-pointer transition-transform hover:scale-110"
                      >
                        <Star
                          className={`w-8 h-8 transition-colors ${
                            isActive
                              ? 'fill-[#EAB308] text-[#EAB308]'
                              : 'text-slate-300 dark:text-[#335B8A]'
                          }`}
                          strokeWidth={1.6}
                        />
                      </button>
                    );
                  })}
                </div>
                <span className="text-sm font-medium text-slate-600 dark:text-slate-300 tabular-nums">
                  {activeStarPreview > 0
                    ? `${activeStarPreview}/5 · ${ratingLabels[activeStarPreview]}`
                    : copy.starUnselected}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label
                  htmlFor="review-name"
                  className="block text-sm font-semibold text-[#0B1F3A] dark:text-slate-200 mb-1.5"
                >
                  {copy.nameLabel}
                </label>
                <input
                  ref={nameInputRef}
                  id="review-name"
                  type="text"
                  required
                  autoComplete="off"
                  maxLength={80}
                  value={customerName}
                  onChange={(e) => {
                    setCustomerName(e.target.value);
                    if (formSuccess) setFormSuccess(null);
                  }}
                  placeholder={copy.namePlaceholder}
                  className="w-full px-3.5 py-2.5 text-sm rounded-lg bg-[#F4F6F9] dark:bg-[#0B1F3A] border border-slate-300 dark:border-[#244B7A] text-[#0B1F3A] dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#EAB308]"
                />
              </div>

              <div>
                <label
                  htmlFor="review-role"
                  className="block text-sm font-semibold text-[#0B1F3A] dark:text-slate-200 mb-1.5"
                >
                  {copy.roleLabel}
                </label>
                <input
                  id="review-role"
                  type="text"
                  autoComplete="off"
                  maxLength={80}
                  value={role}
                  onChange={(e) => {
                    setRole(e.target.value);
                    if (formSuccess) setFormSuccess(null);
                  }}
                  placeholder={copy.rolePlaceholder}
                  className="w-full px-3.5 py-2.5 text-sm rounded-lg bg-[#F4F6F9] dark:bg-[#0B1F3A] border border-slate-300 dark:border-[#244B7A] text-[#0B1F3A] dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#EAB308]"
                />
              </div>

              <div>
                <label
                  htmlFor="review-location"
                  className="block text-sm font-semibold text-[#0B1F3A] dark:text-slate-200 mb-1.5"
                >
                  {copy.locationLabel}
                </label>
                <input
                  id="review-location"
                  type="text"
                  autoComplete="off"
                  maxLength={80}
                  value={location}
                  onChange={(e) => {
                    setLocation(e.target.value);
                    if (formSuccess) setFormSuccess(null);
                  }}
                  placeholder={copy.locationPlaceholder}
                  className="w-full px-3.5 py-2.5 text-sm rounded-lg bg-[#F4F6F9] dark:bg-[#0B1F3A] border border-slate-300 dark:border-[#244B7A] text-[#0B1F3A] dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#EAB308]"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label
                  htmlFor="review-comment"
                  className="block text-sm font-semibold text-[#0B1F3A] dark:text-slate-200"
                >
                  {copy.commentLabel}
                </label>
                <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {comment.length} / 1000
                </span>
              </div>
              <textarea
                id="review-comment"
                required
                rows={3}
                autoComplete="off"
                maxLength={1000}
                value={comment}
                onChange={(e) => {
                  setComment(e.target.value);
                  if (formSuccess) setFormSuccess(null);
                }}
                placeholder={copy.commentPlaceholder}
                className="w-full px-3.5 py-2.5 text-sm rounded-lg bg-[#F4F6F9] dark:bg-[#0B1F3A] border border-slate-300 dark:border-[#244B7A] text-[#0B1F3A] dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#EAB308]"
              />
            </div>

            {formError && (
              <div
                role="alert"
                className="flex items-start gap-2.5 p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{formError}</span>
              </div>
            )}

            {formSuccess && (
              <div
                role="status"
                className="flex items-start gap-2.5 p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-sm text-emerald-900"
              >
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{formSuccess}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 px-6 py-3 text-sm font-semibold text-[#0B1F3A] bg-[#EAB308] hover:bg-[#D99B16] disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
            >
              <Send className="w-4 h-4" />
              <span>{submitting ? copy.submittingBtn : copy.submitBtn}</span>
            </button>
          </form>
        </div>
      </div>
    </section>
  );
}
