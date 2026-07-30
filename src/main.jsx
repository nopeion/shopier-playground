import { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ArrowUpRight,
  Box,
  CheckCircle2,
  Copy,
  CreditCard,
  Link2,
  ListOrdered,
  LoaderCircle,
  Moon,
  Package,
  RefreshCw,
  Trash2,
  Send,
  ShieldCheck,
  Sun,
  Webhook,
  X,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Label, Textarea } from '@/components/ui/form';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import '@/index.css';

const navItems = [
  { value: 'payments', label: 'Payments', icon: CreditCard },
  { value: 'orders', label: 'Orders', icon: ListOrdered },
  { value: 'catalog', label: 'Catalog', icon: Package },
  { value: 'webhooks', label: 'Webhooks', icon: Webhook },
  { value: 'osb', label: 'OSB', icon: ShieldCheck },
  { value: 'retry', label: 'Retry', icon: RefreshCw },
];

const tabTitles = {
  payments: 'Payments',
  orders: 'Orders',
  catalog: 'Catalog',
  webhooks: 'Webhooks',
  osb: 'OSB',
  retry: 'Retry',
};

function createPlaygroundOrderId() {
  return `playground-${Date.now()}`;
}

function toDateInputValue(date) {
  return date.toISOString().slice(0, 10);
}

// Shopier's order list returns an empty array (not an error) when no date
// range is given, rather than defaulting to "all time". Default to a wide
// range so a first click on "List orders" actually shows something.
function defaultOrderDateRange() {
  const end = new Date();
  const start = new Date(end);
  start.setDate(start.getDate() - 365);
  return { start: toDateInputValue(start), end: toDateInputValue(end) };
}

function App() {
  const [theme, setTheme] = useState(() => window.localStorage.getItem('shopier-playground-theme') ?? 'dark');
  const [activeTab, setActiveTab] = useState('payments');
  const [result, setResult] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    window.localStorage.setItem('shopier-playground-theme', theme);
  }, [theme]);

  const resultLink = useMemo(() => {
    const data = result?.data;
    if (!data) return null;
    if (typeof data.checkoutUrl === 'string') return { href: data.checkoutUrl, label: 'Open checkout' };
    if (typeof data.productUrl === 'string') return { href: data.productUrl, label: 'Open product' };
    if (typeof data.paymentUrl === 'string') return { href: data.paymentUrl, label: 'Open product' };
    return null;
  }, [result]);

  async function submitJson(event, endpoint) {
    event.preventDefault();
    setIsSubmitting(true);
    setResult(null);

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        body: new URLSearchParams(new FormData(event.currentTarget)),
      });
      const payload = await response.json();
      setResult(payload);
    } catch (error) {
      setResult({ ok: false, error: error instanceof Error ? error.message : 'Request failed.' });
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <TooltipProvider delayDuration={180}>
      <Tabs value={activeTab} onValueChange={setActiveTab} className="min-h-screen bg-background lg:grid lg:grid-cols-[224px_minmax(0,1fr)_clamp(460px,38vw,620px)]">
        <aside className="border-b border-border bg-card lg:sticky lg:top-0 lg:h-screen lg:border-e lg:border-b-0">
          <div className="flex h-full flex-col px-4 py-4 lg:px-5 lg:py-5">
            <div className="flex items-center justify-between gap-3 lg:block">
              <div className="flex items-center gap-3">
                <div className="grid size-9 place-items-center rounded-lg bg-primary text-primary-foreground shadow-sm">
                  <CreditCard className="size-[18px]" />
                </div>
                <div>
                  <p className="text-sm font-semibold">Shopier</p>
                  <p className="text-xs text-muted-foreground">Playground</p>
                </div>
              </div>
              <ThemeButton theme={theme} onToggle={() => setTheme(theme === 'dark' ? 'light' : 'dark')} className="lg:hidden" />
            </div>

            <TabsList className="mt-5 grid grid-cols-6 gap-1 overflow-x-auto rounded-none bg-transparent p-0 lg:grid-cols-1 lg:gap-1">
              {navItems.map(({ value, label, icon: Icon }) => (
                <TabsTrigger
                  key={value}
                  value={value}
                  className="h-10 min-w-20 justify-center gap-2 rounded-md px-2 text-xs lg:justify-start lg:px-3 lg:text-sm"
                >
                  <Icon className="size-4 shrink-0" />
                  <span className="hidden lg:inline">{label}</span>
                </TabsTrigger>
              ))}
            </TabsList>

          </div>
        </aside>

        <main className="min-w-0 px-4 py-5 sm:px-6 lg:px-8 lg:py-7">
          <header className="mb-6 flex items-start justify-between gap-4">
            <div>
              <h1 className="text-xl font-semibold">{tabTitles[activeTab]}</h1>
              <p className="mt-1 text-sm text-muted-foreground">Test requests with your Shopier account.</p>
            </div>
            <ThemeButton theme={theme} onToggle={() => setTheme(theme === 'dark' ? 'light' : 'dark')} className="hidden lg:inline-flex" />
          </header>

          <TabsContent value="payments">
            <PaymentsView onSubmit={submitJson} submitting={isSubmitting} />
          </TabsContent>
          <TabsContent value="orders">
            <OrdersView onSubmit={submitJson} submitting={isSubmitting} />
          </TabsContent>
          <TabsContent value="catalog">
            <CatalogView onSubmit={submitJson} submitting={isSubmitting} />
          </TabsContent>
          <TabsContent value="webhooks">
            <WebhooksView onSubmit={submitJson} submitting={isSubmitting} />
          </TabsContent>
          <TabsContent value="osb">
            <OsbView onSubmit={submitJson} submitting={isSubmitting} />
          </TabsContent>
          <TabsContent value="retry">
            <RetryView onSubmit={submitJson} submitting={isSubmitting} />
          </TabsContent>
        </main>

        <ResultPanel result={result} resultLink={resultLink} onClear={() => setResult(null)} />
      </Tabs>
    </TooltipProvider>
  );
}

function ThemeButton({ theme, onToggle, className }) {
  const Icon = theme === 'dark' ? Sun : Moon;
  const label = theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme';

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button type="button" variant="ghost" size="icon" className={className} onClick={onToggle} aria-label={label}>
          <Icon className="size-4" />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function PaymentsView({ onSubmit, submitting }) {
  const defaultOrderId = useMemo(createPlaygroundOrderId, []);

  return (
    <div className="grid gap-5">
      <Card>
        <CardHeader>
          <div className="flex items-start gap-3">
            <div className="grid size-8 place-items-center rounded-md bg-primary/12 text-primary"><Link2 className="size-4" /></div>
            <div>
              <CardTitle>Payment Link</CardTitle>
              <CardDescription className="mt-1">Create a product and continue to checkout.</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <form className="grid gap-4" onSubmit={(event) => onSubmit(event, '/api/payments/create-link')}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Title"><Input name="title" defaultValue="Shopier Playground Payment" required /></Field>
              <Field label="Order ID"><Input name="orderId" defaultValue={defaultOrderId} placeholder="Generated automatically" /></Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Amount"><Input name="amount" type="number" min="0.01" step="0.01" defaultValue="10.00" required /></Field>
              <CurrencyField />
            </div>
            <Field label="Image URL"><Input name="imageUrl" type="url" placeholder="https://..." /></Field>
            <Field label="Note"><Input name="customNote" placeholder="Optional" /></Field>
            <div className="border-t border-border pt-4">
              <div className="inline-flex w-fit items-center gap-2">
                <Label htmlFor="hostedCheckout" className="cursor-pointer">Hosted checkout</Label>
                <Switch id="hostedCheckout" name="hostedCheckout" defaultChecked className="shrink-0" />
              </div>
              <p className="mt-1 text-xs text-muted-foreground">Requires product listing to be active in Shopier.</p>
            </div>
            <FormSubmit label="Create checkout" submitting={submitting} />
          </form>
        </CardContent>
      </Card>

    </div>
  );
}

function OrdersView({ onSubmit, submitting }) {
  const defaultRange = useMemo(defaultOrderDateRange, []);

  return (
    <div className="grid gap-5 xl:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle>Order List</CardTitle>
          <CardDescription>Find orders with optional filters.</CardDescription>
        </CardHeader>
        <CardContent>
          <form className="grid gap-4" onSubmit={(event) => onSubmit(event, '/api/orders/list')}>
            <div className="mb-1 flex gap-3 rounded-md border border-border bg-muted/45 p-3 text-xs text-muted-foreground">
              <Send className="mt-0.5 size-4 shrink-0 text-primary" />
              <p>Shopier returns an empty list, not an error, when no date range is given. These default to the last year so the first search finds something.</p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Date start"><Input name="dateStart" type="date" defaultValue={defaultRange.start} /></Field>
              <Field label="Date end"><Input name="dateEnd" type="date" defaultValue={defaultRange.end} /></Field>
              <Field label="Customer email"><Input name="customerEmail" type="email" placeholder="Optional" /></Field>
              <Field label="Product ID"><Input name="productId" placeholder="Optional" /></Field>
              <Field label="Page"><Input name="page" type="number" min="1" placeholder="1" /></Field>
              <Field label="Limit"><Input name="limit" type="number" min="1" max="100" placeholder="20" /></Field>
              <Field label="Fulfillment status"><Input name="fulfillmentStatus" placeholder="Optional" /></Field>
            </div>
            <FormSubmit label="List orders" submitting={submitting} />
          </form>
        </CardContent>
      </Card>

      <div className="grid gap-5">
        <Card>
          <CardHeader>
            <CardTitle>Order Details</CardTitle>
            <CardDescription>Look up a single Shopier order.</CardDescription>
          </CardHeader>
          <CardContent>
            <form className="grid gap-4" onSubmit={(event) => onSubmit(event, '/api/orders/get')}>
              <Field label="Order ID"><Input name="orderId" required /></Field>
              <FormSubmit label="Get order" submitting={submitting} />
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Refund</CardTitle>
            <CardDescription>Create a refund request for an order.</CardDescription>
          </CardHeader>
          <CardContent>
            <form className="grid gap-4" onSubmit={(event) => onSubmit(event, '/api/refunds/create')}>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Order ID"><Input name="orderId" required /></Field>
                <Field label="Amount"><Input name="amount" type="number" min="0.01" step="0.01" required /></Field>
                <Field label="Note"><Input name="note" placeholder="Optional" /></Field>
              </div>
              <FormSubmit label="Create refund" submitting={submitting} />
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function CatalogView({ onSubmit, submitting }) {
  return (
    <div className="grid gap-5 xl:grid-cols-2">
      <div className="grid gap-5">
        <Card>
          <CardHeader>
            <CardTitle>Product List</CardTitle>
            <CardDescription>Find products with optional filters.</CardDescription>
          </CardHeader>
          <CardContent>
            <form className="grid gap-4" onSubmit={(event) => onSubmit(event, '/api/products/list')}>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Product type">
                  <Select name="productType" defaultValue="__any__">
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__any__">Any</SelectItem>
                      <SelectItem value="physical">Physical</SelectItem>
                      <SelectItem value="digital">Digital</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
                <Field label="Stock status">
                  <Select name="stockStatus" defaultValue="__any__">
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__any__">Any</SelectItem>
                      <SelectItem value="inStock">In stock</SelectItem>
                      <SelectItem value="outOfStock">Out of stock</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
                <Field label="Page"><Input name="page" type="number" min="1" placeholder="1" /></Field>
                <Field label="Limit"><Input name="limit" type="number" min="1" max="100" placeholder="20" /></Field>
              </div>
              <FormSubmit label="List products" submitting={submitting} />
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Create Product</CardTitle>
            <CardDescription>Create a Shopier product directly (no checkout).</CardDescription>
          </CardHeader>
          <CardContent>
            <form className="grid gap-4" onSubmit={(event) => onSubmit(event, '/api/products/create')}>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Title"><Input name="title" defaultValue="Playground Product" required /></Field>
                <Field label="Type">
                  <Select name="type" defaultValue="digital">
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="digital">Digital</SelectItem>
                      <SelectItem value="physical">Physical</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
                <Field label="Price"><Input name="price" type="number" min="0.01" step="0.01" defaultValue="10.00" required /></Field>
                <CurrencyField />
                <Field label="Shipping payer">
                  <Select name="shippingPayer" defaultValue="sellerPays">
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="sellerPays">Seller pays</SelectItem>
                      <SelectItem value="buyerPays">Buyer pays</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
                <Field label="Stock quantity"><Input name="stockQuantity" type="number" min="0" placeholder="Optional" /></Field>
              </div>
              <Field label="Image URL"><Input name="imageUrl" type="url" placeholder="https://... (uses .env default when empty)" /></Field>
              <FormSubmit label="Create product" submitting={submitting} />
            </form>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-5">
        <Card>
          <CardHeader>
            <CardTitle>Product Details / Delete</CardTitle>
            <CardDescription>Look up or permanently remove a product.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            <form className="grid gap-4" onSubmit={(event) => onSubmit(event, '/api/products/get')}>
              <Field label="Product ID"><Input name="productId" required /></Field>
              <FormSubmit label="Get product" submitting={submitting} />
            </form>
            <form className="grid gap-2 border-t border-border pt-4" onSubmit={(event) => onSubmit(event, '/api/products/delete')}>
              <Field label="Product ID"><Input name="productId" required /></Field>
              <p className="text-xs text-muted-foreground">Deletes the product on Shopier immediately. This cannot be undone.</p>
              <DeleteSubmit label="Delete product" submitting={submitting} />
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Categories</CardTitle>
            <CardDescription>List, create, and delete product categories.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            <form onSubmit={(event) => onSubmit(event, '/api/categories/list')}>
              <FormSubmit label="List categories" submitting={submitting} />
            </form>
            <form className="grid gap-4 border-t border-border pt-4" onSubmit={(event) => onSubmit(event, '/api/categories/create')}>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Title"><Input name="title" required /></Field>
                <Field label="Placement"><Input name="placement" type="number" min="0" placeholder="Optional" /></Field>
              </div>
              <FormSubmit label="Create category" submitting={submitting} />
            </form>
            <form className="grid gap-2 border-t border-border pt-4" onSubmit={(event) => onSubmit(event, '/api/categories/delete')}>
              <Field label="Category ID"><Input name="categoryId" required /></Field>
              <p className="text-xs text-muted-foreground">Deletes the category on Shopier immediately. This cannot be undone.</p>
              <DeleteSubmit label="Delete category" submitting={submitting} />
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function WebhooksView({ onSubmit, submitting }) {
  const exampleBody = JSON.stringify({ id: 'order-123', status: 'paid' }, null, 2);

  return (
    <Card>
      <CardHeader>
        <div className="flex items-start gap-3">
          <div className="grid size-8 place-items-center rounded-md bg-primary/12 text-primary"><Webhook className="size-4" /></div>
          <div>
            <CardTitle>Verify Webhook</CardTitle>
            <CardDescription className="mt-1">Validate the signed request sent to your endpoint.</CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        <div className="mb-5 flex gap-3 rounded-md border border-border bg-muted/45 p-3 text-sm text-muted-foreground">
          <Send className="mt-0.5 size-4 shrink-0 text-primary" />
          <p>Create the webhook in Shopier Applications, point it to your public endpoint, then paste the received headers and exact request body here.</p>
        </div>
        <form className="grid gap-4" onSubmit={(event) => onSubmit(event, '/api/webhooks/verify')}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Event">
              <Select name="event" defaultValue="order.created">
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="order.created">order.created</SelectItem>
                  <SelectItem value="order.updated">order.updated</SelectItem>
                  <SelectItem value="order.addressUpdated">order.addressUpdated</SelectItem>
                  <SelectItem value="product.created">product.created</SelectItem>
                  <SelectItem value="product.updated">product.updated</SelectItem>
                  <SelectItem value="refund.requested">refund.requested</SelectItem>
                  <SelectItem value="refund.updated">refund.updated</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field label="Signature"><Input name="signature" placeholder="shopier-signature" required /></Field>
            <Field label="Webhook ID"><Input name="webhookId" placeholder="Optional" /></Field>
            <Field label="Timestamp"><Input name="timestamp" placeholder="Optional" /></Field>
            <Field label="Account ID"><Input name="accountId" placeholder="Optional" /></Field>
            <Field label="API version"><Input name="apiVersion" placeholder="Optional" /></Field>
            <Field label="Webhook token"><Input name="webhookToken" type="password" placeholder="Uses .env when empty" /></Field>
          </div>
          <Field label="Raw body"><Textarea name="rawBody" defaultValue={exampleBody} required /></Field>
          <FormSubmit label="Verify webhook" submitting={submitting} />
        </form>
      </CardContent>
    </Card>
  );
}

function OsbView({ onSubmit, submitting }) {
  return (
    <Card>
      <CardHeader>
        <div className="flex items-start gap-3">
          <div className="grid size-8 place-items-center rounded-md bg-muted text-muted-foreground"><ShieldCheck className="size-4" /></div>
          <div>
            <CardTitle>OSB Response</CardTitle>
            <CardDescription className="mt-1">Validate and parse an OSB response.</CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        <form className="grid gap-4" onSubmit={(event) => onSubmit(event, '/api/osb/verify')}>
          <Field label="Hash"><Input name="hash" required /></Field>
          <Field label="res"><Textarea name="res" required /></Field>
          <FormSubmit label="Verify OSB" submitting={submitting} />
        </form>
      </CardContent>
    </Card>
  );
}

function RetryView({ onSubmit, submitting }) {
  return (
    <Card>
      <CardHeader>
        <div className="flex items-start gap-3">
          <div className="grid size-8 place-items-center rounded-md bg-primary/12 text-primary"><RefreshCw className="size-4" /></div>
          <div>
            <CardTitle>Retry Demo</CardTitle>
            <CardDescription className="mt-1">Watch the SDK's retry and backoff logic without a Shopier account.</CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        <div className="mb-5 flex gap-3 rounded-md border border-border bg-muted/45 p-3 text-sm text-muted-foreground">
          <Send className="mt-0.5 size-4 shrink-0 text-primary" />
          <p>This runs the real client against a fake response that fails a set number of times before succeeding. Nothing is sent to Shopier. Watch the result panel for the attempt-by-attempt log.</p>
        </div>
        <form className="grid gap-4" onSubmit={(event) => onSubmit(event, '/api/retry/demo')}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Method">
              <Select name="method" defaultValue="GET">
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="GET">GET (retried by default)</SelectItem>
                  <SelectItem value="POST">POST (retried only if safe)</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field label="Simulated failure">
              <Select name="failStatus" defaultValue="503">
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="503">503 Service Unavailable</SelectItem>
                  <SelectItem value="500">500 Internal Server Error</SelectItem>
                  <SelectItem value="429">429 Too Many Requests</SelectItem>
                  <SelectItem value="network">Network error</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field label="Failures before success"><Input name="failTimes" type="number" min="0" max="5" defaultValue="2" /></Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-3 border-t border-border pt-4">
            <div className="inline-flex w-fit items-center gap-2">
              <Label htmlFor="retryForceRetry" className="cursor-pointer">Force retry POST</Label>
              <Switch id="retryForceRetry" name="forceRetry" className="shrink-0" />
            </div>
            <div className="inline-flex w-fit items-center gap-2">
              <Label htmlFor="retrySendIdempotencyKey" className="cursor-pointer">Send Idempotency-Key</Label>
              <Switch id="retrySendIdempotencyKey" name="sendIdempotencyKey" className="shrink-0" />
            </div>
            <div className="inline-flex w-fit items-center gap-2">
              <Label htmlFor="retrySendRetryAfter" className="cursor-pointer">Send Retry-After: 1s</Label>
              <Switch id="retrySendRetryAfter" name="sendRetryAfter" className="shrink-0" />
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            POST is retried only when "Force retry POST" is on (<code>retry.retryNonIdempotent</code>) — only flip this for an
            endpoint you know is safe to repeat. "Send Idempotency-Key" sends the header for demonstration, but verified live
            against Shopier's API: it does <strong>not</strong> make a repeat safe or change retry behaviour here — Shopier did
            not deduplicate on it. "Retry-After" only matters for a 429 response, and overrides the client's own backoff timing.
          </p>
          <FormSubmit label="Run demo" submitting={submitting} />
        </form>
      </CardContent>
    </Card>
  );
}

function ResultPanel({ result, resultLink, onClear }) {
  const [copied, setCopied] = useState(false);
  const resultText = result ? JSON.stringify(result, null, 2) : 'No result yet.';

  async function copyResult() {
    await navigator.clipboard.writeText(resultText);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1400);
  }

  return (
    <aside className="border-t border-border bg-card lg:sticky lg:top-0 lg:h-screen lg:border-s lg:border-t-0">
      <div className="flex h-full flex-col p-4 sm:p-6 lg:p-6">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold">Result</h2>
          <div className="flex items-center gap-1">
            <IconAction label={copied ? 'Copied' : 'Copy result'} onClick={copyResult} disabled={!result}>
              {copied ? <CheckCircle2 className="size-4" /> : <Copy className="size-4" />}
            </IconAction>
            <IconAction label="Clear result" onClick={onClear} disabled={!result}><X className="size-4" /></IconAction>
          </div>
        </div>
        {resultLink && (
          <Button asChild className="mt-5 w-full">
            <a href={resultLink.href} target="_blank" rel="noreferrer"><ArrowUpRight className="size-4" />{resultLink.label}</a>
          </Button>
        )}
        <pre className={cn('result-code mt-5 min-h-72 flex-1 overflow-auto overscroll-contain rounded-md border bg-muted/35 p-4 font-mono text-xs leading-5 text-foreground lg:min-h-0', !result && 'text-muted-foreground')}>
          <code>{result ? renderJsonTokens(resultText) : resultText}</code>
        </pre>
      </div>
    </aside>
  );
}

function renderJsonTokens(json) {
  const tokenPattern = /("(?:\\.|[^"\\])*")(?=\s*:)|(\"(?:\\.|[^\"\\])*\")|(-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)|\b(true|false|null)\b/g;
  const tokens = [];
  let cursor = 0;
  let match;

  while ((match = tokenPattern.exec(json)) !== null) {
    if (match.index > cursor) tokens.push(json.slice(cursor, match.index));

    const className = match[1]
      ? 'json-key text-violet-500 dark:text-violet-300'
      : match[2]
        ? 'json-string text-teal-600 dark:text-emerald-300'
        : match[3]
          ? 'json-number text-sky-600 dark:text-sky-300'
          : 'json-literal text-amber-600 dark:text-amber-300';

    tokens.push(<span className={className} key={`${match.index}-${match[0]}`}>{match[0]}</span>);
    cursor = tokenPattern.lastIndex;
  }

  if (cursor < json.length) tokens.push(json.slice(cursor));
  return tokens;
}

function IconAction({ label, children, ...props }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button type="button" variant="ghost" size="icon" aria-label={label} {...props}>{children}</Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function Field({ label, children, className }) {
  return (
    <div className={cn('grid min-w-0 gap-2', className)}>
      <Label>{label}</Label>
      {children}
    </div>
  );
}

function CurrencyField() {
  return (
    <Field label="Currency">
      <Select name="currency" defaultValue="TRY">
        <SelectTrigger><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="TRY">TRY</SelectItem>
          <SelectItem value="USD">USD</SelectItem>
          <SelectItem value="EUR">EUR</SelectItem>
        </SelectContent>
      </Select>
    </Field>
  );
}

function FormSubmit({ label, submitting = false }) {
  return (
    <Button type="submit" disabled={submitting} className="w-full sm:w-auto">
      {submitting ? <LoaderCircle className="size-4 animate-spin" /> : <Box className="size-4" />}
      {submitting ? 'Working...' : label}
    </Button>
  );
}

function DeleteSubmit({ label, submitting = false }) {
  return (
    <Button type="submit" variant="destructive" disabled={submitting} className="w-full sm:w-auto">
      {submitting ? <LoaderCircle className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
      {submitting ? 'Working...' : label}
    </Button>
  );
}

createRoot(document.getElementById('root')).render(<App />);
