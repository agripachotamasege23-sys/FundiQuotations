import { useState } from 'react';
import { deleteDoc, doc, updateDoc } from 'firebase/firestore';
import { Eye, EyeOff, Star, Trash2 } from 'lucide-react';
import { db, formatFirestoreActionError, OperationType } from '../../lib/firebase';
import { CustomerReview } from '../../types/portal';

interface AdminReviewsSectionProps {
  reviews: CustomerReview[];
  onRefresh: () => Promise<void>;
}

export function AdminReviewsSection({ reviews, onRefresh }: AdminReviewsSectionProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const avgRating =
    reviews.length > 0
      ? (reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length).toFixed(1)
      : '0.0';

  const handleToggleStatus = async (review: CustomerReview) => {
    setBusyId(review.id);
    setError(null);
    const nextStatus = review.status === 'published' ? 'hidden' : 'published';
    try {
      await updateDoc(doc(db, 'reviews', review.id), {
        status: nextStatus
      });
      await onRefresh();
    } catch (err) {
      setError(formatFirestoreActionError(err, OperationType.UPDATE, `reviews/${review.id}`));
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (review: CustomerReview) => {
    setBusyId(review.id);
    setError(null);
    try {
      await deleteDoc(doc(db, 'reviews', review.id));
      await onRefresh();
    } catch (err) {
      setError(formatFirestoreActionError(err, OperationType.DELETE, `reviews/${review.id}`));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-lg font-bold text-[#0B1F3A]">
            Customer Reviews &amp; Ratings
          </h2>
          <p className="text-sm text-slate-600 mt-1">
            All reviews shown here were submitted directly by customers on the web portal. Hide or
            delete spam entries anytime.
          </p>
        </div>
        <div className="flex items-center gap-6 shrink-0">
          <div>
            <p className="text-xs text-slate-500">Total Reviews</p>
            <p className="font-display text-2xl font-bold text-[#0B1F3A] tabular-nums">
              {reviews.length}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Average Rating</p>
            <p className="font-display text-2xl font-bold text-[#0B1F3A] tabular-nums">
              {avgRating}/5
            </p>
          </div>
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800">
          {error}
        </div>
      )}

      {reviews.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
          No customer reviews have been submitted yet.
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-[#F4F6F9] text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-5 py-3 font-semibold">Customer</th>
                  <th className="px-5 py-3 font-semibold">Rating</th>
                  <th className="px-5 py-3 font-semibold">Comment</th>
                  <th className="px-5 py-3 font-semibold">Status</th>
                  <th className="px-5 py-3 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {reviews.map((review) => (
                  <tr key={review.id} className="align-top">
                    <td className="px-5 py-4 min-w-[170px]">
                      <div className="font-semibold text-[#0B1F3A]">{review.customerName}</div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        {[review.role, review.location].filter(Boolean).join(' · ') || '—'}
                      </div>
                    </td>
                    <td className="px-5 py-4 whitespace-nowrap">
                      <div className="inline-flex items-center gap-0.5">
                        {Array.from({ length: 5 }).map((_, idx) => (
                          <Star
                            key={idx}
                            className={`w-3.5 h-3.5 ${
                              idx < review.rating
                                ? 'fill-[#EAB308] text-[#EAB308]'
                                : 'text-slate-300'
                            }`}
                          />
                        ))}
                      </div>
                      <span className="ml-1.5 font-mono text-xs text-slate-600 tabular-nums">
                        {review.rating}/5
                      </span>
                    </td>
                    <td className="px-5 py-4 max-w-md text-slate-700 leading-relaxed">
                      {review.comment}
                    </td>
                    <td className="px-5 py-4 whitespace-nowrap">
                      <span
                        className={`text-xs font-semibold ${
                          review.status === 'published' ? 'text-emerald-700' : 'text-slate-500'
                        }`}
                      >
                        {review.status === 'published' ? 'Published' : 'Hidden'}
                      </span>
                    </td>
                    <td className="px-5 py-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          disabled={busyId === review.id}
                          onClick={() => void handleToggleStatus(review)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg text-[#0B1F3A] hover:bg-slate-50 disabled:opacity-50"
                        >
                          {review.status === 'published' ? (
                            <>
                              <EyeOff className="w-3.5 h-3.5" />
                              <span>Hide</span>
                            </>
                          ) : (
                            <>
                              <Eye className="w-3.5 h-3.5" />
                              <span>Publish</span>
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          disabled={busyId === review.id}
                          onClick={() => void handleDelete(review)}
                          aria-label={`Delete review from ${review.customerName}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold border border-red-200 rounded-lg text-red-700 hover:bg-red-50 disabled:opacity-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
