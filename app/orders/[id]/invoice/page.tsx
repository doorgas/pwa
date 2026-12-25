'use client';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  ArrowLeftIcon,
  CheckCircle2Icon,
  ClockIcon,
  MapPinIcon,
  PackageIcon,
  PrinterIcon,
  StoreIcon,
  TruckIcon,
  XCircleIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import CurrencySymbol from '@/app/components/CurrencySymbol';
import { formatWeightAuto } from '@/utils/weightUtils';
import { cn } from '@/lib/utils';

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

interface OrderAddon {
  addonId?: string;
  addonTitle?: string;
  title?: string;
  name?: string;
  price?: number | string;
  quantity?: number | string;
}

interface OrderItem {
  id: string;
  productName: string;
  variantTitle: string | null;
  sku: string | null;
  quantity: number;
  weightQuantity: string | number | null;
  price: string | number;
  totalPrice: string | number;
  productImage: string | null;
  addons: unknown;
  groupTitle: string | null;
}

interface Order {
  id: string;
  orderNumber: string;
  email: string;
  phone: string | null;
  status: string;
  paymentStatus: string | null;
  fulfillmentStatus: string | null;
  deliveryStatus: string | null;
  orderType: string | null;
  subtotal: string | number;
  taxAmount: string | number | null;
  shippingAmount: string | number | null;
  discountAmount: string | number | null;
  pointsDiscountAmount: string | number | null;
  pointsToRedeem: number | null;
  totalAmount: string | number;
  currency: string | null;
  deliveryTime: string | null;
  serviceDate: string | null;
  serviceTime: string | null;
  shippingMethod: string | null;
  trackingNumber: string | null;
  notes: string | null;
  deliveryInstructions: string | null;
  cancelReason: string | null;
  createdAt: string;
  billingFirstName: string | null;
  billingLastName: string | null;
  billingAddress1: string | null;
  billingAddress2: string | null;
  billingCity: string | null;
  billingState: string | null;
  billingPostalCode: string | null;
  billingCountry: string | null;
  shippingFirstName: string | null;
  shippingLastName: string | null;
  shippingAddress1: string | null;
  shippingAddress2: string | null;
  shippingCity: string | null;
  shippingState: string | null;
  shippingPostalCode: string | null;
  shippingCountry: string | null;
  user: { name: string | null; displayName: string | null; firstName: string | null; lastName: string | null } | null;
  pickupLocation: { name: string; address: string; instructions: string | null } | null;
  items: OrderItem[];
}

interface StoreIdentity {
  name: string;
  description: string;
  logoUrl: string;
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const amountFormatter = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const toNumber = (value: unknown): number => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

function Money({ value, className, negative = false }: { value: unknown; className?: string; negative?: boolean }) {
  const n = Math.abs(toNumber(value));
  return (
    <span className={cn('inline-flex items-baseline gap-0 tabular-nums whitespace-nowrap', className)}>
      {negative && <span>−</span>}
      <CurrencySymbol className="text-[0.9em]" />
      <span>{amountFormatter.format(n)}</span>
    </span>
  );
}

function parseAddons(raw: unknown): OrderAddon[] {
  if (!raw) return [];
  try {
    const value = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (Array.isArray(value)) return value as OrderAddon[];
    if (typeof value === 'object') return [value as OrderAddon];
  } catch {
    /* malformed JSON in an old order: show the item without addons */
  }
  return [];
}

const addonTotal = (addons: OrderAddon[]) =>
  addons.reduce((sum, addon) => sum + toNumber(addon.price) * (toNumber(addon.quantity) || 1), 0);

const formatDate = (value: string | null | undefined, withTime = false) => {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    ...(withTime ? { hour: 'numeric', minute: '2-digit' } : {}),
  });
};

const titleCase = (value: string | null | undefined) =>
  (value ?? '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

const joinName = (...parts: Array<string | null | undefined>) => parts.filter((p) => p && p.trim()).join(' ').trim();

/** Address lines without empty gaps, ready to render one per line. */
function addressLines(a: {
  address1?: string | null;
  address2?: string | null;
  city?: string | null;
  state?: string | null;
  postalCode?: string | null;
  country?: string | null;
}) {
  const cityLine = [joinName(a.city), joinName(a.state, a.postalCode)].filter(Boolean).join(', ');
  return [a.address1, a.address2, cityLine, a.country].map((l) => (l ?? '').trim()).filter(Boolean);
}

type Tone = 'neutral' | 'success' | 'warning' | 'info' | 'danger';

const toneFor = (status: string | null | undefined): Tone => {
  switch ((status ?? '').toLowerCase()) {
    case 'paid':
    case 'completed':
    case 'delivered':
    case 'fulfilled':
    case 'confirmed':
      return 'success';
    case 'pending':
    case 'partially_fulfilled':
    case 'assigned':
      return 'warning';
    case 'processing':
    case 'shipped':
    case 'out_for_delivery':
      return 'info';
    case 'cancelled':
    case 'failed':
    case 'refunded':
      return 'danger';
    default:
      return 'neutral';
  }
};

const toneClasses: Record<Tone, string> = {
  neutral: 'bg-zinc-100 text-zinc-700 ring-zinc-200',
  success: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  warning: 'bg-amber-50 text-amber-800 ring-amber-200',
  info: 'bg-sky-50 text-sky-700 ring-sky-200',
  danger: 'bg-rose-50 text-rose-700 ring-rose-200',
};

const toneDot: Record<Tone, string> = {
  neutral: 'bg-zinc-400',
  success: 'bg-emerald-500',
  warning: 'bg-amber-500',
  info: 'bg-sky-500',
  danger: 'bg-rose-500',
};

function StatusPill({ label, status }: { label?: string; status: string | null | undefined }) {
  if (!status) return null;
  const tone = toneFor(status);
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide ring-1 ring-inset',
        toneClasses[tone]
      )}
    >
      <span className={cn('h-1.5 w-1.5 rounded-full', toneDot[tone])} />
      {label ? `${label} ${titleCase(status)}` : titleCase(status)}
    </span>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-zinc-400">{children}</p>;
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export default function OrderInvoicePage() {
  const params = useParams();
  const orderId = params.id as string;

  const [order, setOrder] = useState<Order | null>(null);
  const [store, setStore] = useState<StoreIdentity>({ name: '', description: '', logoUrl: '' });
  const [addonCatalog, setAddonCatalog] = useState<Map<string, { title: string }>>(new Map());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [orderRes, storeRes, appearanceRes, addonsRes] = await Promise.all([
        fetch(`/api/orders/${orderId}`),
        fetch('/api/settings/store'),
        fetch('/api/settings/appearance'),
        fetch('/api/addons'),
      ]);

      if (orderRes.status === 404) throw new Error('This order does not exist or was removed.');
      if (!orderRes.ok) throw new Error('The order could not be loaded. Please try again.');
      setOrder((await orderRes.json()) as Order);

      // Store identity is decoration: the invoice still renders without it.
      const identity: StoreIdentity = { name: '', description: '', logoUrl: '' };
      if (storeRes.ok) {
        const data = await storeRes.json().catch(() => null);
        identity.name = data?.settings?.store_name ?? '';
        identity.description = data?.settings?.store_description ?? '';
      }
      if (appearanceRes.ok) {
        const data = await appearanceRes.json().catch(() => null);
        identity.logoUrl = data?.settings?.logo_url ?? '';
      }
      setStore(identity);

      if (addonsRes.ok) {
        const list = await addonsRes.json().catch(() => []);
        if (Array.isArray(list)) {
          setAddonCatalog(new Map(list.map((a: { id: string; title: string }) => [a.id, { title: a.title }])));
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setLoading(false);
    }
  }, [orderId]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (order) document.title = `Invoice ${order.orderNumber}`;
  }, [order]);

  const addonTitle = useCallback(
    (addon: OrderAddon, index: number) =>
      addon.addonTitle ||
      addon.title ||
      addon.name ||
      (addon.addonId && addonCatalog.get(addon.addonId)?.title) ||
      `Add-on ${index + 1}`,
    [addonCatalog]
  );

  const totals = useMemo(() => {
    if (!order) return null;
    const subtotal = toNumber(order.subtotal);
    const discount = toNumber(order.discountAmount);
    const points = toNumber(order.pointsDiscountAmount);
    const tax = toNumber(order.taxAmount);
    const shipping = toNumber(order.shippingAmount);
    const total = toNumber(order.totalAmount);
    return { subtotal, discount, points, tax, shipping, total };
  }, [order]);

  /* ---------------------------------------------------------------- */
  /* Loading / error                                                   */
  /* ---------------------------------------------------------------- */

  if (loading) {
    return (
      <div className="mx-auto w-full max-w-5xl">
        <div className="mb-6 flex items-center justify-between">
          <Skeleton className="h-9 w-40" />
          <Skeleton className="h-9 w-32" />
        </div>
        <div className="rounded-2xl border bg-white p-8 shadow-sm sm:p-12">
          <div className="flex justify-between">
            <Skeleton className="h-12 w-48" />
            <Skeleton className="h-12 w-40" />
          </div>
          <div className="mt-12 grid gap-8 sm:grid-cols-3">
            <Skeleton className="h-28" />
            <Skeleton className="h-28" />
            <Skeleton className="h-28" />
          </div>
          <Skeleton className="mt-12 h-48" />
          <div className="mt-8 flex justify-end">
            <Skeleton className="h-40 w-72" />
          </div>
        </div>
      </div>
    );
  }

  if (error || !order || !totals) {
    return (
      <div className="mx-auto flex w-full max-w-md flex-col items-center py-24 text-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-full bg-rose-50 text-rose-600">
          <XCircleIcon className="h-6 w-6" />
        </div>
        <h1 className="mt-4 text-lg font-semibold text-zinc-900">Invoice unavailable</h1>
        <p className="mt-1 text-sm text-zinc-500">{error || 'Order not found.'}</p>
        <div className="mt-6 flex gap-2">
          <Button variant="outline" asChild>
            <Link href="/orders">
              <ArrowLeftIcon /> Back to orders
            </Link>
          </Button>
          <Button onClick={load}>Try again</Button>
        </div>
      </div>
    );
  }

  /* ---------------------------------------------------------------- */
  /* Derived display values                                            */
  /* ---------------------------------------------------------------- */

  const isPaid = (order.paymentStatus ?? '').toLowerCase() === 'paid';
  const isCancelled = (order.status ?? '').toLowerCase() === 'cancelled';
  const isRefunded = (order.paymentStatus ?? '').toLowerCase() === 'refunded';
  const isPickup = (order.orderType ?? '').toLowerCase() === 'pickup';

  const customerName =
    joinName(order.billingFirstName, order.billingLastName) ||
    joinName(order.user?.firstName, order.user?.lastName) ||
    order.user?.displayName ||
    order.user?.name ||
    order.email;

  const billing = addressLines({
    address1: order.billingAddress1,
    address2: order.billingAddress2,
    city: order.billingCity,
    state: order.billingState,
    postalCode: order.billingPostalCode,
    country: order.billingCountry,
  });
  const shipping = addressLines({
    address1: order.shippingAddress1,
    address2: order.shippingAddress2,
    city: order.shippingCity,
    state: order.shippingState,
    postalCode: order.shippingPostalCode,
    country: order.shippingCountry,
  });
  const recipientName = joinName(order.shippingFirstName, order.shippingLastName);

  const scheduled = order.serviceDate
    ? `${formatDate(order.serviceDate)}${order.serviceTime ? ` at ${order.serviceTime}` : ''}`
    : order.deliveryTime || '';

  const storeName = store.name || 'Admin Panel';
  const storeInitial = storeName.trim().charAt(0).toUpperCase() || 'S';
  const items = order.items ?? [];

  return (
    <>
      <style jsx global>{`
        @page {
          size: A4;
          margin: 12mm;
        }
        @media print {
          html,
          body {
            background: #fff !important;
          }
          body * {
            visibility: hidden;
          }
          .invoice-sheet,
          .invoice-sheet * {
            visibility: visible;
          }
          .invoice-sheet {
            position: absolute;
            inset: 0 auto auto 0;
            width: 100%;
            margin: 0;
            border: 0 !important;
            border-radius: 0 !important;
            box-shadow: none !important;
            padding: 0 !important;
          }
          .print-hidden {
            display: none !important;
          }
          .invoice-row {
            break-inside: avoid;
          }
          .invoice-table thead {
            display: table-header-group;
          }
          .invoice-totals-box {
            break-inside: avoid;
          }
          a {
            text-decoration: none !important;
            color: inherit !important;
          }
        }
      `}</style>

      <div className="mx-auto w-full max-w-5xl">
        {/* Toolbar */}
        <div className="print-hidden mb-6 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Button variant="ghost" size="sm" asChild className="-ml-2 text-zinc-600">
              <Link href={`/orders/edit/${order.id}`}>
                <ArrowLeftIcon /> Back to order
              </Link>
            </Button>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" asChild>
              <Link href="/orders">All orders</Link>
            </Button>
            <Button size="sm" onClick={() => window.print()}>
              <PrinterIcon /> Print or save PDF
            </Button>
          </div>
        </div>

        {/* Sheet */}
        <article className="invoice-sheet relative overflow-hidden rounded-2xl border border-zinc-200 bg-white text-zinc-900 shadow-[0_1px_2px_rgba(0,0,0,0.04),0_12px_40px_-12px_rgba(0,0,0,0.12)]">
          <div className="h-1.5 w-full bg-zinc-900 print:h-1" />

          <div className="px-6 py-8 sm:px-10 sm:py-10 lg:px-14 lg:py-12 print:px-0 print:py-4">
            {/* Header */}
            <header className="flex flex-col gap-8 sm:flex-row sm:items-start sm:justify-between print:flex-row">
              <div className="flex items-center gap-4">
                {store.logoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={store.logoUrl}
                    alt={storeName}
                    className="h-14 w-14 shrink-0 rounded-xl object-contain ring-1 ring-zinc-200 print:h-12 print:w-12"
                  />
                ) : (
                  <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-zinc-900 text-xl font-semibold text-white print:h-12 print:w-12">
                    {storeInitial}
                  </div>
                )}
                <div className="min-w-0">
                  <p className="text-lg font-semibold leading-tight tracking-tight">{storeName}</p>
                  {store.description && (
                    <p className="mt-0.5 line-clamp-2 max-w-xs text-sm text-zinc-500">{store.description}</p>
                  )}
                </div>
              </div>

              <div className="sm:text-right print:text-right">
                <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-zinc-400">Invoice</p>
                <p className="mt-1 whitespace-nowrap font-mono text-2xl font-semibold tracking-tight sm:text-[28px]">
                  #{order.orderNumber}
                </p>
                <p className="mt-1 text-sm text-zinc-500">Issued {formatDate(order.createdAt, true)}</p>
                <div className="mt-3 flex flex-wrap gap-1.5 sm:justify-end print:justify-end">
                  <StatusPill status={order.status} />
                  <StatusPill status={order.paymentStatus} label="Payment" />
                </div>
              </div>
            </header>

            {/* Cancelled banner */}
            {isCancelled && (
              <div className="mt-8 flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
                <XCircleIcon className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <p className="font-medium">This order was cancelled.</p>
                  {order.cancelReason && <p className="mt-0.5 text-rose-700/90">{order.cancelReason}</p>}
                </div>
              </div>
            )}

            {/* Parties */}
            <section className="mt-10 grid gap-8 border-t border-zinc-200 pt-8 sm:grid-cols-2 lg:grid-cols-3 print:mt-5 print:grid-cols-[1fr_1fr_1.15fr] print:gap-6 print:pt-5">
              <div>
                <SectionLabel>Billed to</SectionLabel>
                <p className="mt-3 text-sm font-semibold">{customerName}</p>
                <div className="mt-1 space-y-0.5 text-sm text-zinc-600">
                  {billing.map((line) => (
                    <p key={line}>{line}</p>
                  ))}
                </div>
                <div className="mt-3 space-y-0.5 text-sm text-zinc-500">
                  <p className="break-all">{order.email}</p>
                  {order.phone && <p>{order.phone}</p>}
                </div>
              </div>

              <div>
                <SectionLabel>{isPickup ? 'Pickup at' : 'Deliver to'}</SectionLabel>
                {isPickup ? (
                  order.pickupLocation ? (
                    <>
                      <p className="mt-3 flex items-center gap-1.5 text-sm font-semibold">
                        <StoreIcon className="h-3.5 w-3.5 text-zinc-400" />
                        {order.pickupLocation.name}
                      </p>
                      <p className="mt-1 whitespace-pre-line text-sm text-zinc-600">{order.pickupLocation.address}</p>
                      {order.pickupLocation.instructions && (
                        <p className="mt-2 text-xs text-zinc-500">{order.pickupLocation.instructions}</p>
                      )}
                    </>
                  ) : (
                    <p className="mt-3 text-sm text-zinc-500">Pickup location to be confirmed</p>
                  )
                ) : (
                  <>
                    <p className="mt-3 text-sm font-semibold">{recipientName || customerName}</p>
                    <div className="mt-1 space-y-0.5 text-sm text-zinc-600">
                      {(shipping.length ? shipping : billing).map((line) => (
                        <p key={line}>{line}</p>
                      ))}
                      {!shipping.length && !billing.length && <p className="text-zinc-400">No address on file</p>}
                    </div>
                    {order.deliveryInstructions && (
                      <p className="mt-2 text-xs text-zinc-500">
                        <span className="font-medium text-zinc-600">Instructions: </span>
                        {order.deliveryInstructions}
                      </p>
                    )}
                  </>
                )}
              </div>

              <div className="sm:col-span-2 lg:col-span-1 print:col-span-1">
                <SectionLabel>Order details</SectionLabel>
                <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-sm">
                  <dt className="text-zinc-500">Order date</dt>
                  <dd className="text-right font-medium sm:text-left lg:text-right print:text-right">{formatDate(order.createdAt)}</dd>

                  <dt className="text-zinc-500">Type</dt>
                  <dd className="flex items-center justify-end gap-1.5 font-medium sm:justify-start lg:justify-end print:justify-end">
                    {isPickup ? (
                      <StoreIcon className="h-3.5 w-3.5 text-zinc-400" />
                    ) : (
                      <TruckIcon className="h-3.5 w-3.5 text-zinc-400" />
                    )}
                    {titleCase(order.orderType) || 'Delivery'}
                  </dd>

                  {scheduled && (
                    <>
                      <dt className="text-zinc-500">Scheduled</dt>
                      <dd className="text-right font-medium sm:text-left lg:text-right print:text-right">{scheduled}</dd>
                    </>
                  )}

                  {!isPickup && order.deliveryStatus && (
                    <>
                      <dt className="text-zinc-500">Delivery</dt>
                      <dd className="text-right font-medium sm:text-left lg:text-right print:text-right">{titleCase(order.deliveryStatus)}</dd>
                    </>
                  )}

                  {order.shippingMethod && (
                    <>
                      <dt className="text-zinc-500">Method</dt>
                      <dd className="text-right font-medium sm:text-left lg:text-right print:text-right">{order.shippingMethod}</dd>
                    </>
                  )}

                  {order.trackingNumber && (
                    <>
                      <dt className="text-zinc-500">Tracking</dt>
                      <dd className="break-all text-right font-mono text-[13px] font-medium sm:text-left lg:text-right print:text-right">
                        {order.trackingNumber}
                      </dd>
                    </>
                  )}

                  {order.currency && (
                    <>
                      <dt className="text-zinc-500">Currency</dt>
                      <dd className="text-right font-medium sm:text-left lg:text-right print:text-right">{order.currency}</dd>
                    </>
                  )}
                </dl>
              </div>
            </section>

            {/* Items */}
            <section className="mt-10 print:mt-6">
              {/* Phones: one card per line, no horizontal scrolling */}
              <ul className="divide-y divide-zinc-100 border-t border-zinc-900/80 sm:hidden print:hidden">
                {items.length === 0 && (
                  <li className="py-12 text-center text-sm text-zinc-500">No items on this order</li>
                )}
                {items.map((item, index) => {
                  const addons = parseAddons(item.addons);
                  const grams = toNumber(item.weightQuantity);
                  const byWeight = grams > 0;
                  const qtyLabel = byWeight ? formatWeightAuto(grams).formattedString : `${item.quantity} ×`;
                  return (
                    <li key={item.id ?? index} className="py-4">
                      <div className="flex gap-3">
                        {item.productImage ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={item.productImage} alt="" className="h-11 w-11 shrink-0 rounded-lg object-cover ring-1 ring-zinc-200" />
                        ) : (
                          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-zinc-100 text-zinc-400 ring-1 ring-zinc-200">
                            <PackageIcon className="h-4 w-4" />
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-start justify-between gap-3">
                            <p className="font-medium leading-snug text-zinc-900">{item.productName}</p>
                            <Money value={item.totalPrice} className="shrink-0 font-medium" />
                          </div>
                          {(item.variantTitle || item.groupTitle) && (
                            <p className="mt-0.5 text-xs text-zinc-500">{[item.variantTitle, item.groupTitle].filter(Boolean).join(' · ')}</p>
                          )}
                          <p className="mt-1 text-xs text-zinc-500">
                            <span className="tabular-nums">{qtyLabel}</span> <Money value={item.price} />
                            {byWeight && <span> per {qtyLabel}</span>}
                            {item.sku && <span className="whitespace-nowrap font-mono text-zinc-400"> · {item.sku}</span>}
                          </p>
                          {addons.length > 0 && (
                            <ul className="mt-2 space-y-0.5 border-l-2 border-zinc-200 pl-3 text-xs text-zinc-600">
                              {addons.map((addon, i) => {
                                const qty = toNumber(addon.quantity) || 1;
                                return (
                                  <li key={i} className="flex items-baseline justify-between gap-4">
                                    <span className="truncate">
                                      {addonTitle(addon, i)}
                                      {qty > 1 && <span className="text-zinc-400"> × {qty}</span>}
                                    </span>
                                    <Money value={toNumber(addon.price) * qty} className="shrink-0 text-zinc-500" />
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>

              <div className="hidden sm:block print:block">
                <table className="invoice-table w-full border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-zinc-900 text-[11px] font-semibold uppercase tracking-[0.14em] text-zinc-500">
                      <th scope="col" className="pb-3 pr-4 text-left font-semibold">
                        Item
                      </th>
                      <th scope="col" className="hidden pb-3 pr-4 text-left font-semibold md:table-cell">
                        SKU
                      </th>
                      <th scope="col" className="pb-3 pr-4 text-right font-semibold">
                        Qty
                      </th>
                      <th scope="col" className="pb-3 pr-4 text-right font-semibold">
                        Unit price
                      </th>
                      <th scope="col" className="pb-3 text-right font-semibold">
                        Amount
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {items.length === 0 && (
                      <tr>
                        <td colSpan={5} className="py-12 text-center text-sm text-zinc-500">
                          <PackageIcon className="mx-auto mb-2 h-5 w-5 text-zinc-300" />
                          No items on this order
                        </td>
                      </tr>
                    )}
                    {items.map((item, index) => {
                      const addons = parseAddons(item.addons);
                      const extras = addonTotal(addons);
                      const grams = toNumber(item.weightQuantity);
                      const byWeight = grams > 0;
                      const weightLabel = byWeight ? formatWeightAuto(grams).formattedString : '';
                      return (
                        <tr key={item.id ?? index} className="invoice-row align-top">
                          <td className="py-4 pr-4 print:py-3">
                            <div className="flex gap-3">
                              {item.productImage ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                  src={item.productImage}
                                  alt=""
                                  className="h-11 w-11 shrink-0 rounded-lg object-cover ring-1 ring-zinc-200"
                                />
                              ) : (
                                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-zinc-100 text-zinc-400 ring-1 ring-zinc-200">
                                  <PackageIcon className="h-4 w-4" />
                                </div>
                              )}
                              <div className="min-w-0">
                                <p className="font-medium leading-snug text-zinc-900">{item.productName}</p>
                                {(item.variantTitle || item.groupTitle) && (
                                  <p className="mt-0.5 text-xs text-zinc-500">
                                    {[item.variantTitle, item.groupTitle].filter(Boolean).join(' · ')}
                                  </p>
                                )}
                                {item.sku && <p className="mt-0.5 font-mono text-[11px] text-zinc-400 md:hidden">{item.sku}</p>}
                                {addons.length > 0 && (
                                  <ul className="mt-2 space-y-0.5 border-l-2 border-zinc-200 pl-3 text-xs text-zinc-600">
                                    {addons.map((addon, i) => {
                                      const qty = toNumber(addon.quantity) || 1;
                                      return (
                                        <li key={i} className="flex items-baseline justify-between gap-4">
                                          <span className="truncate">
                                            {addonTitle(addon, i)}
                                            {qty > 1 && <span className="text-zinc-400"> × {qty}</span>}
                                          </span>
                                          <Money value={toNumber(addon.price) * qty} className="shrink-0 text-zinc-500" />
                                        </li>
                                      );
                                    })}
                                  </ul>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="hidden whitespace-nowrap py-4 pr-4 font-mono text-xs text-zinc-500 md:table-cell print:py-3">{item.sku || '—'}</td>
                          <td className="py-4 pr-4 text-right tabular-nums print:py-3">
                            {byWeight ? (
                              <span className="whitespace-nowrap">{weightLabel}</span>
                            ) : (
                              <span>{item.quantity}</span>
                            )}
                          </td>
                          <td className="py-4 pr-4 text-right text-zinc-700 print:py-3">
                            <Money value={item.price} />
                            {byWeight && <p className="mt-0.5 text-[11px] text-zinc-400">per {weightLabel}</p>}
                            {extras > 0 && (
                              <p className="mt-0.5 whitespace-nowrap text-[11px] text-zinc-400">
                                + <Money value={extras} /> add-ons
                              </p>
                            )}
                          </td>
                          <td className="py-4 text-right font-medium text-zinc-900 print:py-3">
                            <Money value={item.totalPrice} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Totals */}
            <section className="invoice-totals mt-8 flex flex-col-reverse gap-8 border-t border-zinc-200 pt-8 lg:flex-row lg:items-start lg:justify-between print:mt-5 print:flex-row print:gap-10 print:pt-5">
              <div className="max-w-md flex-1 space-y-5 text-sm print:space-y-3">
                {order.notes && (
                  <div>
                    <SectionLabel>Notes</SectionLabel>
                    <p className="mt-2 whitespace-pre-line text-zinc-600">{order.notes}</p>
                  </div>
                )}
                {order.pointsToRedeem ? (
                  <div>
                    <SectionLabel>Loyalty</SectionLabel>
                    <p className="mt-2 text-zinc-600">
                      {order.pointsToRedeem.toLocaleString('en-US')} points redeemed on this order.
                    </p>
                  </div>
                ) : null}
                <div>
                  <SectionLabel>Thank you</SectionLabel>
                  <p className="mt-2 text-zinc-600">
                    Thank you for your order. Questions about this invoice? Reply to the confirmation e-mail and quote
                    order <span className="font-mono text-zinc-800">#{order.orderNumber}</span>.
                  </p>
                </div>
              </div>

              <div className="invoice-totals-box w-full lg:w-80 print:w-72">
                <dl className="space-y-2.5 text-sm print:space-y-1.5">
                  <div className="flex items-baseline justify-between">
                    <dt className="text-zinc-500">Subtotal</dt>
                    <dd className="font-medium">
                      <Money value={totals.subtotal} />
                    </dd>
                  </div>
                  {totals.discount > 0 && (
                    <div className="flex items-baseline justify-between">
                      <dt className="text-zinc-500">Discount</dt>
                      <dd className="font-medium text-emerald-700">
                        <Money value={totals.discount} negative />
                      </dd>
                    </div>
                  )}
                  {totals.points > 0 && (
                    <div className="flex items-baseline justify-between">
                      <dt className="text-zinc-500">Points discount</dt>
                      <dd className="font-medium text-emerald-700">
                        <Money value={totals.points} negative />
                      </dd>
                    </div>
                  )}
                  {totals.tax > 0 && (
                    <div className="flex items-baseline justify-between">
                      <dt className="text-zinc-500">Tax</dt>
                      <dd className="font-medium">
                        <Money value={totals.tax} />
                      </dd>
                    </div>
                  )}
                  {totals.shipping > 0 && (
                    <div className="flex items-baseline justify-between">
                      <dt className="text-zinc-500">{isPickup ? 'Service fee' : order.orderType === 'shipping' ? 'Shipping' : 'Delivery'}</dt>
                      <dd className="font-medium">
                        <Money value={totals.shipping} />
                      </dd>
                    </div>
                  )}
                </dl>

                <div className="mt-4 rounded-xl bg-zinc-900 px-5 py-4 text-white print:mt-3 print:py-3">
                  <div className="flex items-baseline justify-between">
                    <span className="text-xs font-semibold uppercase tracking-[0.14em] text-zinc-400">Total</span>
                    <Money value={totals.total} className="text-2xl font-semibold tracking-tight" />
                  </div>
                </div>

                <div
                  className={cn(
                    'mt-3 flex items-center justify-between rounded-xl px-4 py-3 text-sm ring-1 ring-inset print:mt-2 print:py-2',
                    isPaid
                      ? 'bg-emerald-50 text-emerald-800 ring-emerald-200'
                      : isRefunded
                        ? 'bg-zinc-50 text-zinc-700 ring-zinc-200'
                        : 'bg-amber-50 text-amber-900 ring-amber-200'
                  )}
                >
                  <span className="flex items-center gap-2 font-medium">
                    {isPaid ? (
                      <CheckCircle2Icon className="h-4 w-4" />
                    ) : isRefunded ? (
                      <XCircleIcon className="h-4 w-4" />
                    ) : (
                      <ClockIcon className="h-4 w-4" />
                    )}
                    {isPaid ? 'Paid in full' : isRefunded ? 'Refunded' : 'Balance due'}
                  </span>
                  <Money value={isRefunded ? 0 : totals.total} className="font-semibold" />
                </div>
              </div>
            </section>
          </div>

          {/* Footer */}
          <footer className="flex flex-col gap-1 border-t border-zinc-100 bg-zinc-50/60 px-6 py-4 text-[11px] text-zinc-400 sm:flex-row sm:items-center sm:justify-between sm:px-10 lg:px-14 print:hidden">
            <span className="flex items-center gap-1.5">
              <MapPinIcon className="h-3 w-3" />
              {storeName}
              {isPickup && order.pickupLocation ? ` · ${order.pickupLocation.name}` : ''}
            </span>
            <span className="font-mono">
              Invoice #{order.orderNumber} · {formatDate(order.createdAt)}
            </span>
          </footer>
        </article>
      </div>
    </>
  );
}
