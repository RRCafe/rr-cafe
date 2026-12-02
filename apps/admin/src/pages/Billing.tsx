import { CACHE_KEYS, getCached, setCached } from '../lib/offlineCache';
import { useEffect, useState, useRef, useMemo } from 'react';
import { supabase } from '../lib/supabase';
import { Calculator, Plus, Minus, Check, Receipt, Trash2, Search, ShoppingBag, Banknote, QrCode, Utensils, X, Printer, User, Phone, CheckCircle2, RotateCcw } from 'lucide-react';
import { ConfirmModal } from '../components/ConfirmModal';
import { ReceiptModal, type ReceiptData } from '../components/ReceiptModal';

interface MenuItem {
  id: string;
  name: string;
  price: number;
  is_veg: boolean;
  business_type: string;
}

interface CartItem extends MenuItem {
  lineId: string;
  quantity: number;
  isTakeaway: boolean;
}

interface PricingConfig {
  packaging_fee: number;
  packaging_fee_type: 'per_order' | 'per_item';
}

interface BillingDraft {
  cart: CartItem[];
  orderType: 'dine_in' | 'dine_out';
  paymentMethod: 'cash' | 'direct_qr';
  customerName: string;
  customerPhone: string;
  draftOrderId: string | null;
  draftCreatedAt: string | null;
  printedSignature: string | null;
}

const BILLING_DRAFT_KEY = 'rr_billing_draft_v1';

function loadBillingDraft(): BillingDraft {
  try {
    const raw = localStorage.getItem(BILLING_DRAFT_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const loadedOrderType = parsed.orderType === 'dine_out' ? 'dine_out' : 'dine_in';
      const loadedCart: CartItem[] = Array.isArray(parsed.cart)
        ? parsed.cart.map((c: any) => ({
            ...c,
            lineId: typeof c.lineId === 'string' && c.lineId ? c.lineId : crypto.randomUUID(),
            isTakeaway: typeof c.isTakeaway === 'boolean' ? c.isTakeaway : loadedOrderType === 'dine_out',
          }))
        : [];
      return {
        cart: loadedCart,
        orderType: loadedOrderType,
        paymentMethod: parsed.paymentMethod === 'direct_qr' ? 'direct_qr' : 'cash',
        customerName: typeof parsed.customerName === 'string' ? parsed.customerName : '',
        customerPhone: typeof parsed.customerPhone === 'string' ? parsed.customerPhone : '',
        draftOrderId: typeof parsed.draftOrderId === 'string' ? parsed.draftOrderId : null,
        draftCreatedAt: typeof parsed.draftCreatedAt === 'string' ? parsed.draftCreatedAt : null,
        printedSignature: typeof parsed.printedSignature === 'string' ? parsed.printedSignature : null,
      };
    }
  } catch {
    // ignore corrupt draft
  }
  return {
    cart: [],
    orderType: 'dine_in',
    paymentMethod: 'cash',
    customerName: '',
    customerPhone: '',
    draftOrderId: null,
    draftCreatedAt: null,
    printedSignature: null,
  };
}

let cachedBillingItems: MenuItem[] = getCached<any[]>(CACHE_KEYS.MENU_ITEMS, []).filter(
  item => item && item.is_available !== false
);

export default function Billing() {
  const initialDraft = useMemo(() => loadBillingDraft(), []);
  const [items, setItems] = useState<MenuItem[]>(cachedBillingItems);
  const [cart, setCart] = useState<CartItem[]>(initialDraft.cart);
  const [orderType, setOrderType] = useState<'dine_in' | 'dine_out'>(initialDraft.orderType);
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'direct_qr'>(initialDraft.paymentMethod);
  const [customerName, setCustomerName] = useState(initialDraft.customerName);
  const [customerPhone, setCustomerPhone] = useState(initialDraft.customerPhone);
  const [draftOrderId, setDraftOrderId] = useState<string | null>(initialDraft.draftOrderId);
  const [draftCreatedAt, setDraftCreatedAt] = useState<string | null>(initialDraft.draftCreatedAt);
  const [printedSignature, setPrintedSignature] = useState<string | null>(initialDraft.printedSignature);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [modalConfig, setModalConfig] = useState({ isOpen: false, title: '', message: '', isError: false });
  const [checkoutSuccessMsg, setCheckoutSuccessMsg] = useState<string | null>(null);
  const [showReceipt, setShowReceipt] = useState(false);
  const [receiptData, setReceiptData] = useState<ReceiptData | null>(null);
  const [pricingConfig, setPricingConfig] = useState<PricingConfig | null>(() =>
    getCached<PricingConfig | null>(CACHE_KEYS.PRICING_CONFIG, null)
  );

  // Combobox state
  const [searchQuery, setSearchQuery] = useState('');
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const searchRef = useRef<HTMLDivElement>(null);
  const lastItemTapRef = useRef<{ lineId: string; time: number } | null>(null);

  useEffect(() => {
    fetchItems();
    fetchPricingConfig();

    const handleFocus = () => {
      fetchPricingConfig();
    };

    const handleClickOutside = (event: MouseEvent) => {
      if (searchRef.current && !searchRef.current.contains(event.target as Node)) {
        setIsDropdownOpen(false);
      }
    };

    const pricingChannel = supabase
      .channel('billing-pricing-config')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'pricing_config' }, () => {
        fetchPricingConfig();
      })
      .subscribe();

    window.addEventListener('focus', handleFocus);
    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('mousedown', handleClickOutside);
      supabase.removeChannel(pricingChannel);
    };
  }, []);

  // Persist active draft locally so bill state is retained until checkout
  useEffect(() => {
    try {
      const draft: BillingDraft = {
        cart,
        orderType,
        paymentMethod,
        customerName,
        customerPhone,
        draftOrderId,
        draftCreatedAt,
        printedSignature,
      };
      localStorage.setItem(BILLING_DRAFT_KEY, JSON.stringify(draft));
    } catch {
      // ignore storage errors
    }
  }, [cart, orderType, paymentMethod, customerName, customerPhone, draftOrderId, draftCreatedAt, printedSignature]);

  // Reset print state if cart becomes empty
  useEffect(() => {
    if (cart.length === 0 && (printedSignature !== null || draftOrderId !== null)) {
      setPrintedSignature(null);
      setDraftOrderId(null);
      setDraftCreatedAt(null);
    }
  }, [cart.length, printedSignature, draftOrderId]);

  const fetchItems = async () => {
    const { data, error } = await supabase
      .from('menu_items')
      .select('*')
      .eq('is_available', true)
      .order('name');
    if (!error && data) {
      cachedBillingItems = data;
      setItems(data);
      setCached(CACHE_KEYS.MENU_ITEMS, data);
    }
  };

  const fetchPricingConfig = async () => {
    const { data, error } = await supabase
      .from('pricing_config')
      .select('packaging_fee, packaging_fee_type')
      .order('id', { ascending: true })
      .limit(1)
      .maybeSingle();

    if (!error && data) {
      const normalizedType =
        String(data.packaging_fee_type || 'per_order').trim().toLowerCase() === 'per_item'
          ? 'per_item'
          : 'per_order';
      const normalizedConfig: PricingConfig = {
        packaging_fee: Number(data.packaging_fee ?? 0),
        packaging_fee_type: normalizedType,
      };
      setPricingConfig(normalizedConfig);
      setCached(CACHE_KEYS.PRICING_CONFIG, normalizedConfig);
    }
  };

  const filteredItems = items.filter(item =>
    item.name.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const addToCart = (item: MenuItem) => {
    const defaultTakeaway = orderType === 'dine_out';
    setCart(prev => {
      const existing = prev.find(i => i.id === item.id && i.isTakeaway === defaultTakeaway);
      if (existing) {
        return prev.map(i => i.lineId === existing.lineId ? { ...i, quantity: i.quantity + 1 } : i);
      }
      return [
        ...prev,
        {
          ...item,
          lineId: crypto.randomUUID(),
          quantity: 1,
          isTakeaway: defaultTakeaway,
        },
      ];
    });
    setSearchQuery('');
    setIsDropdownOpen(false);
  };

  const updateQuantity = (lineId: string, delta: number) => {
    setCart(prev => prev.map(item => {
      if (item.lineId === lineId) {
        const newQ = item.quantity + delta;
        return newQ > 0 ? { ...item, quantity: newQ } : item;
      }
      return item;
    }).filter(item => item.quantity > 0));
  };

  const setQuantity = (lineId: string, value: number) => {
    if (value < 0 || isNaN(value)) return;
    setCart(prev => prev.map(item => {
      if (item.lineId === lineId) {
        return value === 0 ? { ...item, quantity: 0 } : { ...item, quantity: value };
      }
      return item;
    }).filter(item => item.quantity > 0));
  };

  const removeFromCart = (lineId: string) => {
    setCart(prev => prev.filter(item => item.lineId !== lineId));
  };

  const toggleItemTakeaway = (lineId: string) => {
    setCart(prev => prev.map(item => (
      item.lineId === lineId ? { ...item, isTakeaway: !item.isTakeaway } : item
    )));
  };

  // Duplicate item right below itself with inverted takeaway checkbox and quantity 1
  const handleItemNameClick = (lineId: string) => {
    const now = Date.now();
    const prevTap = lastItemTapRef.current;
    if (prevTap && prevTap.lineId === lineId && now - prevTap.time < 350) {
      lastItemTapRef.current = null;
      setCart(prev => {
        const idx = prev.findIndex(i => i.lineId === lineId);
        if (idx === -1) return prev;
        const source = prev[idx];
        const duplicated: CartItem = {
          ...source,
          lineId: crypto.randomUUID(),
          quantity: 1,
          isTakeaway: !source.isTakeaway,
        };
        return [...prev.slice(0, idx + 1), duplicated, ...prev.slice(idx + 1)];
      });
    } else {
      lastItemTapRef.current = { lineId, time: now };
    }
  };

  const handleOrderTypeChange = (nextType: 'dine_in' | 'dine_out') => {
    setOrderType(nextType);
    const shouldCheckAll = nextType === 'dine_out';
    setCart(prev => prev.map(item => ({ ...item, isTakeaway: shouldCheckAll })));
  };

  const resetBillDraft = () => {
    setCart([]);
    setOrderType('dine_in');
    setPaymentMethod('cash');
    setCustomerName('');
    setCustomerPhone('');
    setDraftOrderId(null);
    setDraftCreatedAt(null);
    setPrintedSignature(null);
    try {
      localStorage.removeItem(BILLING_DRAFT_KEY);
    } catch {
      // ignore
    }
  };

  const total = Number(cart.reduce((sum, item) => sum + (item.price * item.quantity), 0).toFixed(2));
  const totalItems = cart.reduce((sum, item) => sum + item.quantity, 0);
  const takeawayQtyCount = cart
    .filter(item => item.isTakeaway)
    .reduce((sum, item) => sum + item.quantity, 0);

  // Sync effective order type with checked items (dine_out if all checked, dine_in if none checked)
  const effectiveOrderType: 'dine_in' | 'dine_out' =
    cart.length > 0 && cart.every(i => i.isTakeaway)
      ? 'dine_out'
      : cart.length > 0 && cart.every(i => !i.isTakeaway)
        ? 'dine_in'
        : orderType;

  // Apply packaging fees strictly to checked takeaway items
  const packagingFee = takeawayQtyCount > 0
    ? Number(
        (pricingConfig?.packaging_fee_type === 'per_item'
          ? (pricingConfig?.packaging_fee || 0) * takeawayQtyCount
          : (pricingConfig?.packaging_fee || 0)
        ).toFixed(2)
      )
    : 0;
  const grandTotal = Number((total + packagingFee).toFixed(2));

  // Snapshot signature of the current bill; any modification resets the button back to "Print"
  const billSignature = useMemo(
    () =>
      JSON.stringify({
        items: cart.map(i => ({
          lineId: i.lineId,
          id: i.id,
          name: i.name,
          price: i.price,
          quantity: i.quantity,
          isTakeaway: i.isTakeaway,
        })),
        orderType: effectiveOrderType,
        paymentMethod,
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim(),
        packagingFee,
        grandTotal,
      }),
    [cart, effectiveOrderType, paymentMethod, customerName, customerPhone, packagingFee, grandTotal]
  );

  const isReadyToCheckout = cart.length > 0 && printedSignature !== null && printedSignature === billSignature;

  // Step 1: Preview / Print / Download receipt locally WITHOUT writing to the database
  const handlePrintPreview = () => {
    if (cart.length === 0) return;
    const orderUuid = draftOrderId || crypto.randomUUID();
    const nowIso = new Date().toISOString();
    const orderIdDisplay = `#${orderUuid.slice(0, 8).toUpperCase()}`;

    setDraftOrderId(orderUuid);
    setDraftCreatedAt(nowIso);
    setPrintedSignature(billSignature);

    setReceiptData({
      orderId: orderIdDisplay,
      createdAt: nowIso,
      orderType: effectiveOrderType,
      paymentMethod,
      customerName: customerName.trim() || null,
      customerPhone: customerPhone.trim() || null,
      items: cart.map(item => ({
        id: item.lineId,
        name: item.name,
        price: item.price,
        quantity: item.quantity,
        isTakeaway: item.isTakeaway,
      })),
      total,
      packagingFee,
      takeawayCount: takeawayQtyCount,
      grandTotal,
      totalItems,
    });
    setShowReceipt(true);
  };

  // Step 2: Persist the finalized bill to Supabase when there are no pending edits after printing
  const handleCheckout = async () => {
    if (cart.length === 0 || !isReadyToCheckout) return;
    setIsSubmitting(true);

    try {
      const orderUuid = draftOrderId || crypto.randomUUID();
      const createdAtIso = draftCreatedAt || new Date().toISOString();
      const cleanName = customerName.trim() || null;
      const cleanPhone = customerPhone.trim() || null;

      const { data: orderData, error: orderError } = await supabase
        .from('orders')
        .insert({
          id: orderUuid,
          status: 'delivered',
          order_type: effectiveOrderType,
          grand_total: grandTotal,
          items_subtotal: total,
          packaging_fee: packagingFee,
          business_type: cart[0]?.business_type || 'cafe',
          source: 'pos_manual',
          customer_name: cleanName,
          customer_phone: cleanPhone,
          created_at: createdAtIso,
        })
        .select()
        .single();

      if (orderError) throw orderError;

      const orderItems = cart.map(item => ({
        order_id: orderData.id,
        menu_item_id: item.id,
        item_name: item.name,
        is_takeaway: item.isTakeaway,
        quantity: item.quantity,
        unit_price: item.price,
        total_price: item.price * item.quantity,
      }));

      const { error: itemsError } = await supabase.from('order_items').insert(orderItems);
      if (itemsError) throw itemsError;

      const { error: paymentError } = await supabase.from('payments').insert({
        order_id: orderData.id,
        amount: grandTotal,
        payment_status: 'manual_success',
        payment_method: paymentMethod,
      });
      if (paymentError) throw paymentError;

      const orderIdDisplay = `#${orderData.id.slice(0, 8).toUpperCase()}`;
      resetBillDraft();
      setCheckoutSuccessMsg(`Order ${orderIdDisplay} checked out successfully!`);
      setTimeout(() => setCheckoutSuccessMsg(null), 4000);
    } catch (err: any) {
      console.error(err);
      setModalConfig({
        isOpen: true,
        title: 'Error',
        message: 'Error completing order: ' + (err.message || 'Unknown error'),
        isError: true,
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="flex flex-col min-h-[calc(100vh-theme(spacing.16))] md:h-screen h-auto p-4 md:p-6 bg-gray-50/50">
      <div className="flex justify-between items-center mb-4 md:mb-6 shrink-0 gap-3">
        <div className="flex items-center gap-2.5">
          <div className="md:hidden w-8 h-8 bg-blue-600 rounded-lg flex items-center justify-center shadow-sm shadow-blue-500/30 shrink-0">
            <Calculator className="w-5 h-5 text-white" />
          </div>
          <h2 className="text-xl md:text-2xl font-bold text-gray-800 tracking-tight">Billing</h2>
        </div>

        {checkoutSuccessMsg && (
          <div className="flex items-center gap-2 bg-green-50 border border-green-200 text-green-700 px-3.5 py-2 rounded-xl text-xs md:text-sm font-bold shadow-sm">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{checkoutSuccessMsg}</span>
          </div>
        )}

        {cart.length > 0 && !checkoutSuccessMsg && (
          <button
            type="button"
            onClick={resetBillDraft}
            className="flex items-center gap-1.5 text-xs font-semibold text-gray-500 hover:text-red-600 bg-white border border-gray-200 hover:border-red-200 px-3 py-1.5 rounded-xl transition-colors shadow-sm"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Clear Bill
          </button>
        )}
      </div>

      <div className="flex flex-col lg:flex-row gap-4 md:gap-6 flex-1 min-h-0">
        {/* Left Side - Search & Cart List */}
        <div className="flex-1 flex flex-col min-h-[400px] md:min-h-0 bg-white rounded-2xl shadow-sm border border-gray-100">

          {/* Item Search Bar */}
          <div className="p-3 md:p-4 border-b border-gray-100 bg-white z-50 shrink-0" ref={searchRef}>
            <div className="relative mt-2">
              <div className="flex items-center border border-gray-200 rounded-xl bg-gray-50 overflow-hidden focus-within:ring-2 focus-within:ring-blue-500/20 focus-within:border-blue-500 transition-all">
                <Search className="w-5 h-5 text-gray-400 ml-4" />
                <input
                  type="text"
                  placeholder="Search and add items..."
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setIsDropdownOpen(true);
                  }}
                  onFocus={() => setIsDropdownOpen(true)}
                  className="flex-1 p-3.5 bg-transparent outline-none text-gray-700 placeholder-gray-400 text-sm md:text-base font-medium"
                />
                {searchQuery && (
                  <button onClick={() => setSearchQuery('')} className="p-2 mr-1 text-gray-400 hover:text-gray-600 rounded-lg">
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              {/* Combobox Dropdown */}
              {isDropdownOpen && searchQuery && (
                <div className="absolute top-full left-0 right-0 mt-2 bg-white border border-gray-100 rounded-xl shadow-xl shadow-gray-200/50 z-50 max-h-72 overflow-y-auto custom-scrollbar">
                  {filteredItems.length === 0 ? (
                    <div className="p-6 text-gray-500 text-center text-sm">No items found matching "{searchQuery}"</div>
                  ) : (
                    <ul className="py-2">
                      {filteredItems.map(item => (
                        <li
                          key={item.id}
                          onClick={() => addToCart(item)}
                          className="px-4 py-3 hover:bg-gray-50 cursor-pointer flex justify-between items-center transition-colors group"
                        >
                          <div className="flex items-center gap-3">
                            <span className="text-base">{item.is_veg ? '🟩' : '🟥'}</span>
                            <span className="font-semibold text-gray-700 group-hover:text-blue-600 transition-colors">{item.name}</span>
                          </div>
                          <div className="flex items-center gap-3">
                            <span className="text-[10px] uppercase tracking-wider font-bold bg-gray-100 px-2 py-1 rounded-md text-gray-500">{item.business_type}</span>
                            <span className="font-bold text-gray-900">₹{item.price}</span>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Cart Container - Mobile Cards */}
          <div className="flex-1 min-h-[200px] overflow-y-auto bg-gray-50/30 p-2 md:hidden hide-scrollbar">
            {cart.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-gray-400 p-8">
                <ShoppingBag className="w-12 h-12 mb-4 opacity-30" />
                <p className="text-base font-medium">Cart is empty</p>
                <p className="text-xs text-center mt-1 opacity-70">Search for items above to start adding</p>
              </div>
            ) : (
              <div className="space-y-3">
                {cart.map((item, index) => (
                  <div key={item.lineId} className="bg-white p-3 rounded-xl shadow-sm border border-gray-100 flex flex-col gap-3">
                    <div className="flex justify-between items-start gap-2">
                      <div className="flex items-start gap-2 min-w-0">
                        <span className="text-xs font-bold text-gray-400 mt-0.5">{index + 1}.</span>
                        <span className="text-xs mt-0.5">{item.is_veg ? '🟩' : '🟥'}</span>
                        <div className="flex flex-col min-w-0">
                          <button
                            type="button"
                            onClick={() => handleItemNameClick(item.lineId)}
                            title="Double-tap to duplicate item"
                            className="text-left font-semibold text-gray-800 text-sm leading-tight select-none cursor-pointer hover:text-blue-600 transition-colors"
                          >
                            {item.name}
                            {item.isTakeaway && (
                              <span className="ml-1.5 text-[10px] font-bold text-orange-600 bg-orange-50 px-1.5 py-0.5 rounded">(T)</span>
                            )}
                          </button>
                          <span className="text-xs text-gray-500 mt-0.5">₹{item.price} per item</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button onClick={() => removeFromCart(item.lineId)} className="p-1.5 text-gray-400 hover:text-red-500 bg-gray-50 rounded-lg">
                          <Trash2 className="w-4 h-4" />
                        </button>
                        <input
                          type="checkbox"
                          checked={item.isTakeaway}
                          onChange={() => toggleItemTakeaway(item.lineId)}
                          title="Takeaway packaging"
                          aria-label={`Takeaway packaging for ${item.name}`}
                          className="w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500 cursor-pointer accent-blue-600"
                        />
                      </div>
                    </div>

                    <div className="flex items-center justify-between pt-2 border-t border-gray-50">
                      <div className="flex items-center gap-1 bg-gray-50 p-1 rounded-lg border border-gray-100">
                        <button onClick={() => updateQuantity(item.lineId, -1)} className="p-1.5 text-gray-500 hover:text-blue-600 hover:bg-white rounded-md shadow-sm transition-all active:scale-95">
                          <Minus className="w-4 h-4" />
                        </button>
                        <span className="w-8 text-center font-bold text-sm text-gray-800">{item.quantity}</span>
                        <button onClick={() => updateQuantity(item.lineId, 1)} className="p-1.5 text-gray-500 hover:text-blue-600 hover:bg-white rounded-md shadow-sm transition-all active:scale-95">
                          <Plus className="w-4 h-4" />
                        </button>
                      </div>
                      <span className="font-bold text-gray-900">₹{item.price * item.quantity}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Cart Container - Desktop Table */}
          <div className="hidden md:block flex-1 min-h-[200px] overflow-y-auto">
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 bg-white/95 backdrop-blur border-b border-gray-100 shadow-sm z-10">
                <tr>
                  <th className="p-4 font-semibold text-gray-500 text-sm uppercase tracking-wider w-12">#</th>
                  <th className="p-4 font-semibold text-gray-500 text-sm uppercase tracking-wider">Item Details</th>
                  <th className="p-4 font-semibold text-gray-500 text-sm uppercase tracking-wider text-right w-24">Price</th>
                  <th className="p-4 font-semibold text-gray-500 text-sm uppercase tracking-wider text-center w-36">Quantity</th>
                  <th className="p-4 font-semibold text-gray-500 text-sm uppercase tracking-wider text-right w-28">Total</th>
                  <th className="p-4 font-semibold text-gray-500 text-sm uppercase tracking-wider text-center w-24"></th>
                </tr>
              </thead>
              <tbody>
                {cart.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="p-16 text-center text-gray-400">
                      <div className="flex flex-col items-center">
                        <ShoppingBag className="w-12 h-12 mb-4 text-gray-300" />
                        <p className="text-lg font-medium text-gray-500">Cart is empty</p>
                        <p className="text-sm mt-1">Search and add items using the bar above</p>
                      </div>
                    </td>
                  </tr>
                ) : (
                  cart.map((item, index) => (
                    <tr key={item.lineId} className="border-b border-gray-50 hover:bg-gray-50/80 transition-colors group">
                      <td className="p-4 text-gray-400 text-sm font-medium">{index + 1}</td>
                      <td className="p-4 font-semibold text-gray-700">
                        <div className="flex items-center gap-2.5">
                          <span className="text-sm shadow-sm rounded-md bg-white p-0.5">{item.is_veg ? '🟩' : '🟥'}</span>
                          <button
                            type="button"
                            onClick={() => handleItemNameClick(item.lineId)}
                            title="Double-click to duplicate below"
                            className="text-left font-semibold text-gray-700 hover:text-blue-600 transition-colors cursor-pointer select-none"
                          >
                            {item.name}
                            {item.isTakeaway && (
                              <span className="ml-1.5 text-[11px] font-bold text-orange-600 bg-orange-50 px-1.5 py-0.5 rounded">(T)</span>
                            )}
                          </button>
                        </div>
                      </td>
                      <td className="p-4 text-right font-medium text-gray-500">₹{item.price}</td>
                      <td className="p-4">
                        <div className="flex items-center justify-center gap-1 border border-gray-200 rounded-xl bg-gray-50 p-1 w-[104px] mx-auto transition-colors focus-within:border-blue-400 focus-within:ring-2 focus-within:ring-blue-100">
                          <button onClick={() => updateQuantity(item.lineId, -1)} className="p-1.5 text-gray-500 hover:text-blue-600 hover:bg-white rounded-lg shadow-sm transition-all">
                            <Minus className="w-4 h-4" />
                          </button>
                          <input
                            type="number"
                            value={item.quantity}
                            onChange={(e) => setQuantity(item.lineId, parseInt(e.target.value) || 0)}
                            className="w-8 text-center font-bold text-sm bg-transparent outline-none appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                            min="1"
                          />
                          <button onClick={() => updateQuantity(item.lineId, 1)} className="p-1.5 text-gray-500 hover:text-blue-600 hover:bg-white rounded-lg shadow-sm transition-all">
                            <Plus className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                      <td className="p-4 text-right font-bold text-gray-800 text-lg">₹{item.price * item.quantity}</td>
                      <td className="p-4 text-center">
                        <div className="flex items-center justify-center gap-2">
                          <button
                            onClick={() => removeFromCart(item.lineId)}
                            className="p-2 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded-xl transition-all opacity-0 group-hover:opacity-100"
                          >
                            <Trash2 className="w-5 h-5" />
                          </button>
                          <input
                            type="checkbox"
                            checked={item.isTakeaway}
                            onChange={() => toggleItemTakeaway(item.lineId)}
                            title="Takeaway packaging"
                            aria-label={`Takeaway packaging for ${item.name}`}
                            className="w-4 h-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500 cursor-pointer accent-blue-600 transition-all opacity-0 group-hover:opacity-100"
                          />
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Right Side - Payment Summary & Controls */}
        <div className="w-full lg:w-96 flex flex-col shrink-0 gap-4 md:gap-6 pb-20 md:pb-0">

          {/* Order Details Card */}
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5">
            <h3 className="font-bold text-gray-800 mb-4 flex items-center gap-2">
              <Receipt className="w-5 h-5 text-gray-400" />
              Order Configuration
            </h3>

            <div className="space-y-4">
              {/* Modern Segmented Control for Order Type */}
              <div className="bg-gray-100 p-1.5 rounded-xl flex gap-1 relative">
                <button
                  type="button"
                  onClick={() => handleOrderTypeChange('dine_in')}
                  className={`flex-1 flex items-center justify-center gap-2 py-2.5 rounded-lg text-sm font-semibold transition-all duration-200 ${
                    orderType === 'dine_in' ? 'bg-white text-gray-800 shadow-sm' : 'text-gray-500 hover:text-gray-700'
                  }`}
                >
                  <Utensils className="w-4 h-4" />
                  Dine In
                </button>
                <button
                  type="button"
                  onClick={() => handleOrderTypeChange('dine_out')}
                  className={`flex-1 flex items-center justify-center gap-2 py-2.5 rounded-lg text-sm font-semibold transition-all duration-200 ${
                    orderType === 'dine_out' ? 'bg-white text-gray-800 shadow-sm' : 'text-gray-500 hover:text-gray-700'
                  }`}
                >
                  <ShoppingBag className="w-4 h-4" />
                  Takeaway
                </button>
              </div>

              {/* Modern Segmented Control for Payment Method */}
              <div className="bg-gray-100 p-1.5 rounded-xl flex gap-1 relative">
                <button
                  type="button"
                  onClick={() => setPaymentMethod('cash')}
                  className={`flex-1 flex items-center justify-center gap-2 py-2.5 rounded-lg text-sm font-semibold transition-all duration-200 ${
                    paymentMethod === 'cash' ? 'bg-white text-green-600 shadow-sm border-b-2 border-green-500' : 'text-gray-500 hover:text-gray-700'
                  }`}
                >
                  <Banknote className="w-4 h-4" />
                  Cash
                </button>
                <button
                  type="button"
                  onClick={() => setPaymentMethod('direct_qr')}
                  className={`flex-1 flex items-center justify-center gap-2 py-2.5 rounded-lg text-sm font-semibold transition-all duration-200 ${
                    paymentMethod === 'direct_qr' ? 'bg-white text-blue-600 shadow-sm border-b-2 border-blue-500' : 'text-gray-500 hover:text-gray-700'
                  }`}
                >
                  <QrCode className="w-4 h-4" />
                  UPI / QR
                </button>
              </div>

              {/* Optional Customer Details */}
              <div className="pt-2 border-t border-gray-100 space-y-2.5">
                <div className="flex items-center border border-gray-200 rounded-xl bg-gray-50/70 px-3 py-2 focus-within:ring-2 focus-within:ring-blue-500/20 focus-within:border-blue-500 transition-all">
                  <User className="w-4 h-4 text-gray-400 mr-2.5 shrink-0" />
                  <input
                    type="text"
                    placeholder="Customer Name (Optional)"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    className="flex-1 bg-transparent outline-none text-sm text-gray-800 placeholder-gray-400 font-medium"
                  />
                  {customerName && (
                    <button
                      type="button"
                      onClick={() => setCustomerName('')}
                      className="text-gray-400 hover:text-gray-600 ml-1"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <div className="flex items-center border border-gray-200 rounded-xl bg-gray-50/70 px-3 py-2 focus-within:ring-2 focus-within:ring-blue-500/20 focus-within:border-blue-500 transition-all">
                  <Phone className="w-4 h-4 text-gray-400 mr-2.5 shrink-0" />
                  <input
                    type="tel"
                    placeholder="Phone Number (Optional)"
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    className="flex-1 bg-transparent outline-none text-sm text-gray-800 placeholder-gray-400 font-medium"
                  />
                  {customerPhone && (
                    <button
                      type="button"
                      onClick={() => setCustomerPhone('')}
                      className="text-gray-400 hover:text-gray-600 ml-1"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Grand Total & Print / Checkout Card */}
          <div className="bg-white text-gray-900 border border-gray-100 rounded-2xl shadow-xl p-6 mt-auto">
            <div className="flex justify-between items-end mb-6">
              <div className="w-full">
                <p className="text-gray-500 font-medium text-sm mb-1">Subtotal ({totalItems} items)</p>
                <div className="text-2xl font-black tracking-tight">₹{total}</div>
                {packagingFee > 0 && (
                  <div className="flex items-center justify-between text-sm text-gray-600 mt-2">
                    <span>
                      Packaging Fee (
                      {pricingConfig?.packaging_fee_type === 'per_item'
                        ? `₹${pricingConfig.packaging_fee} × ${takeawayQtyCount}`
                        : `x${takeawayQtyCount} per order`}
                      )
                    </span>
                    <span className="font-semibold ml-4">+₹{packagingFee}</span>
                  </div>
                )}
                {packagingFee > 0 ? (
                  <div className="text-3xl font-black tracking-tight mt-2 text-blue-700">
                    ₹{grandTotal} <span className="text-sm font-medium text-gray-500">total</span>
                  </div>
                ) : (
                  <div className="text-4xl font-black tracking-tight mt-1">₹{grandTotal}</div>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={isReadyToCheckout ? handleCheckout : handlePrintPreview}
              disabled={isSubmitting || cart.length === 0}
              className={`w-full py-4 rounded-xl font-bold text-lg flex items-center justify-center gap-2 transition-all active:scale-[0.98] ${
                cart.length === 0
                  ? 'bg-gray-800 text-gray-500 cursor-not-allowed'
                  : !isReadyToCheckout
                    ? 'bg-blue-600 hover:bg-blue-500 text-white shadow-lg shadow-blue-600/25'
                    : paymentMethod === 'cash'
                      ? 'bg-green-500 hover:bg-green-400 text-white shadow-lg shadow-green-500/25'
                      : 'bg-indigo-600 hover:bg-indigo-500 text-white shadow-lg shadow-indigo-600/25'
              }`}
            >
              {isSubmitting ? (
                <>
                  <div className="w-6 h-6 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  <span>Completing Checkout...</span>
                </>
              ) : cart.length === 0 ? (
                <>
                  <Check className="w-6 h-6" />
                  <span>Add Items to Bill</span>
                </>
              ) : !isReadyToCheckout ? (
                <>
                  <Printer className="w-6 h-6" />
                  <span>Print</span>
                </>
              ) : (
                <>
                  <Check className="w-6 h-6" />
                  <span>Checkout</span>
                </>
              )}
            </button>
          </div>

        </div>
      </div>

      <ConfirmModal
        isOpen={modalConfig.isOpen}
        title={modalConfig.title}
        message={modalConfig.message}
        onConfirm={() => setModalConfig(prev => ({ ...prev, isOpen: false }))}
        onCancel={() => setModalConfig(prev => ({ ...prev, isOpen: false }))}
        hideCancel={modalConfig.isError}
        confirmText={modalConfig.isError ? 'OK' : 'Confirm'}
        isDestructive={modalConfig.isError}
      />

      {showReceipt && receiptData && (
        <ReceiptModal
          data={receiptData}
          onClose={() => {
            setShowReceipt(false);
          }}
        />
      )}
    </div>
  );
}
