import { CACHE_KEYS, getCached, setCached } from '../lib/offlineCache';
import { useEffect, useState, useRef, useCallback } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { History, Search, MapPin, X, ExternalLink, Bike, Receipt, ShoppingBag, Truck, Calendar, Phone, Package, Map as MapIcon, BarChart2, Printer, Loader2 } from 'lucide-react';
import { APIProvider, Map, AdvancedMarker } from '@vis.gl/react-google-maps';
import { DirectionsRoute } from '../components/DirectionsRoute';
import { ReceiptModal } from '../components/ReceiptModal';

interface Order {
  id: string;
  created_at: string;
  status: string;
  order_type: string;
  grand_total: number;
  partner_commission: number;
  owner_platform_fee: number;
  source: string;
  delivery_address: string;
  delivery_lat?: number;
  delivery_lng?: number;
  delivery_partner_id?: string;
  picked_up_at?: string;
  delivered_at?: string;
  order_number?: string;
  customer_name?: string | null;
  customer_phone?: string | null;
  packaging_fee?: number | null;
  customer: { name: string; phone: string } | null;
  partner: { name: string; phone_number: string; current_lat?: number; current_lng?: number } | null;
  payments?: { razorpay_order_id: string, razorpay_payment_id: string, payment_method: string }[];
}

interface OrderItem {
  id: string;
  item_name?: string | null;
  menu_item_id?: string | null;
  is_takeaway?: boolean;
  menu_items?: { name: string, is_veg: boolean } | null;
  quantity: number;
  unit_price: number;
  total_price: number;
}

const getShortOrderId = (id: string) => id.split('-')[0].toUpperCase();

function LiveDeliveryMap({ 
  orderId, status, apiKey, initialLat, initialLng, customerLat, customerLng, hasPartner
}: { 
  orderId: string, status: string, apiKey: string, initialLat?: number, initialLng?: number, customerLat?: number, customerLng?: number, hasPartner: boolean
}) {
  const [partnerLoc, setPartnerLoc] = useState<{lat: number, lng: number} | null>(
    initialLat && initialLng ? { lat: initialLat, lng: initialLng } : null
  );
  
  const cafeLoc = { lat: 8.395596, lng: 78.052598 };

  useEffect(() => {
    if (!hasPartner) return;
    const trackChannel = supabase.channel(`track-${orderId}`)
      .on('broadcast', { event: 'loc' }, (payload) => {
        if (payload.payload) setPartnerLoc({ lat: payload.payload.lat, lng: payload.payload.lng });
      }).subscribe();
    return () => { supabase.removeChannel(trackChannel); };
  }, [orderId, hasPartner]);

  const isDelivered = status === 'delivered';
  const isOutForDelivery = status === 'out_for_delivery';
  const isPre = status === 'placed' || status === 'preparing' || status === 'ready' || status === 'pending';

  let mapCenter = cafeLoc;
  let showCafe = !isDelivered;
  let showCustomer = !!(customerLat && customerLng);
  let showPartner = !!partnerLoc && !isDelivered;

  let routes: any[] = [];
  let gmapsLink = '';

  if (isDelivered && customerLat && customerLng) {
    mapCenter = { lat: customerLat, lng: customerLng };
    showCafe = false;
    showPartner = false;
    gmapsLink = `https://www.google.com/maps/search/?api=1&query=${customerLat},${customerLng}`;
  } else if (isOutForDelivery && partnerLoc && customerLat && customerLng) {
    mapCenter = partnerLoc;
    routes.push({ origin: partnerLoc, dest: { lat: customerLat, lng: customerLng } });
    gmapsLink = `https://www.google.com/maps/dir/?api=1&origin=${partnerLoc.lat},${partnerLoc.lng}&destination=${customerLat},${customerLng}`;
  } else if (isPre && hasPartner && partnerLoc && customerLat && customerLng) {
    mapCenter = cafeLoc;
    routes.push({ origin: partnerLoc, dest: cafeLoc });
    routes.push({ origin: cafeLoc, dest: { lat: customerLat, lng: customerLng } });
    gmapsLink = `https://www.google.com/maps/dir/?api=1&origin=${partnerLoc.lat},${partnerLoc.lng}&destination=${customerLat},${customerLng}&waypoints=${cafeLoc.lat},${cafeLoc.lng}`;
  } else if (isPre && !hasPartner && customerLat && customerLng) {
    mapCenter = { lat: customerLat, lng: customerLng };
    routes.push({ origin: { lat: customerLat, lng: customerLng }, dest: cafeLoc });
    gmapsLink = `https://www.google.com/maps/dir/?api=1&origin=${customerLat},${customerLng}&destination=${cafeLoc.lat},${cafeLoc.lng}`;
  } else if (customerLat && customerLng) {
    mapCenter = { lat: customerLat, lng: customerLng };
    gmapsLink = `https://www.google.com/maps/search/?api=1&query=${customerLat},${customerLng}`;
  }

  return (
    <div className="flex flex-col gap-2 mt-4">
      <div className="h-[300px] md:h-[400px] w-full rounded-2xl overflow-hidden shadow-inner border border-gray-100">
        <APIProvider apiKey={apiKey}>
          <Map defaultCenter={mapCenter} defaultZoom={14} gestureHandling={'greedy'} disableDefaultUI={true} mapId="live-map-admin">
            {showCafe && <AdvancedMarker position={cafeLoc}><MapPin className="text-red-500 w-8 h-8 drop-shadow-md" /></AdvancedMarker>}
            {showCustomer && <AdvancedMarker position={{ lat: customerLat!, lng: customerLng! }}><MapPin className="text-blue-500 w-8 h-8 drop-shadow-md" /></AdvancedMarker>}
            {showPartner && <AdvancedMarker position={partnerLoc!}><Bike className="text-purple-600 bg-white p-1 rounded-full shadow-lg w-8 h-8" /></AdvancedMarker>}
            {routes.map((r, i) => <DirectionsRoute key={i} origin={r.origin} destination={r.dest} />)}
          </Map>
        </APIProvider>
      </div>
      {gmapsLink && (
        <a href={gmapsLink} target="_blank" rel="noopener noreferrer" className="text-sm font-bold text-blue-600 hover:text-blue-500 flex items-center justify-center gap-1.5 bg-blue-50 py-2.5 rounded-xl border border-blue-100 transition-colors active:scale-95">
          <MapIcon className="w-4 h-4" /> Open in Google Maps
        </a>
      )}
    </div>
  );
}

const PAGE_SIZE = 50;
const ORDERS_SELECT = `
  id, created_at, status, order_type, grand_total, packaging_fee, partner_commission, owner_platform_fee, source, delivery_address, delivery_lat, delivery_lng, delivery_partner_id, picked_up_at, delivered_at, customer_name, customer_phone,
  customer(name, phone),
  partner:delivery_partners(name, phone_number, current_lat, current_lng),
  payments(razorpay_order_id, razorpay_payment_id, payment_method)
`;

function formatOrderRow(d: any): Order {
  return {
    ...d,
    customer: d.customer || null,
    partner: d.partner || null,
  };
}

let cachedOrders: Order[] = getCached(CACHE_KEYS.ORDERS_HISTORY, []);

export default function Orders() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [orders, setOrders] = useState<Order[]>(cachedOrders);
  const [loading, setLoading] = useState(() => cachedOrders.length === 0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [selectedOrderItems, setSelectedOrderItems] = useState<OrderItem[]>([]);
  const [modalLoading, setModalLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [showOrderReceipt, setShowOrderReceipt] = useState(false);
  const loadMoreRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const isFetchingRef = useRef(false);
  const ordersLengthRef = useRef(orders.length);
  ordersLengthRef.current = orders.length;
  const mapKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '';

  const viewOrderDetails = useCallback(async (order: Order) => {
    setSearchParams({ order_id: order.id });
    setSelectedOrder(order);
    setModalLoading(true);
    const { data, error } = await supabase
      .from('order_items')
      .select('id, item_name, menu_item_id, is_takeaway, quantity, unit_price, total_price, menu_items(name, is_veg)')
      .eq('order_id', order.id);

    if (!error && data) {
      setSelectedOrderItems(data as any);
    }
    setModalLoading(false);
  }, [setSearchParams]);

  const fetchOrdersPage = useCallback(async (offset: number, append: boolean): Promise<Order[] | null> => {
    if (isFetchingRef.current) return null;
    isFetchingRef.current = true;

    if (append) {
      setLoadingMore(true);
    } else if (cachedOrders.length === 0) {
      setLoading(true);
    }

    try {
      const { data, error } = await supabase
        .from('orders')
        .select(ORDERS_SELECT)
        .order('created_at', { ascending: false })
        .range(offset, offset + PAGE_SIZE - 1);

      if (error) {
        console.error('Error fetching order history:', error);
        return null;
      }

      const formattedData = (data || []).map(formatOrderRow);
      setHasMore(formattedData.length === PAGE_SIZE);

      if (append) {
        setOrders(prev => {
          const existingIds = new Set(prev.map(o => o.id));
          const uniqueNext = formattedData.filter(o => !existingIds.has(o.id));
          return [...prev, ...uniqueNext];
        });
      } else {
        cachedOrders = formattedData;
        setOrders(formattedData);
        setCached(CACHE_KEYS.ORDERS_HISTORY, formattedData, PAGE_SIZE);
      }

      return formattedData;
    } finally {
      setLoading(false);
      setLoadingMore(false);
      isFetchingRef.current = false;
    }
  }, []);

  useEffect(() => {
    fetchOrdersPage(0, false).then(async (firstPage) => {
      const orderId = searchParams.get('order_id');
      if (!orderId) return;
      const found = firstPage?.find((o: Order) => o.id === orderId);
      if (found) {
        viewOrderDetails(found);
      } else {
        const { data } = await supabase
          .from('orders')
          .select(ORDERS_SELECT)
          .eq('id', orderId)
          .maybeSingle();
        if (data) viewOrderDetails(formatOrderRow(data));
      }
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Load next 50 orders when scrolling to bottom
  const handleLoadMore = useCallback(() => {
    if (!hasMore || loading || loadingMore || isFetchingRef.current || searchQuery.trim() !== '') return;
    fetchOrdersPage(ordersLengthRef.current, true);
  }, [hasMore, loading, loadingMore, searchQuery, fetchOrdersPage]);

  useEffect(() => {
    const target = loadMoreRef.current;
    if (!target || !hasMore || searchQuery.trim() !== '') return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          handleLoadMore();
        }
      },
      { root: null, rootMargin: '120px', threshold: 0 }
    );

    observer.observe(target);
    return () => observer.disconnect();
  }, [hasMore, searchQuery, handleLoadMore, orders.length]);

  const handleContainerScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 140) {
      handleLoadMore();
    }
  };

  const filteredOrders = orders.filter(o => {
    const idNum = o.order_number || getShortOrderId(o.id);
    const q = searchQuery.toLowerCase();
    const custName = (o.customer?.name || o.customer_name || '').toLowerCase();
    const custPhone = (o.customer?.phone || o.customer_phone || '').toLowerCase();
    return o.id.toLowerCase().includes(q) ||
           idNum.toLowerCase().includes(q) ||
           custName.includes(q) ||
           custPhone.includes(q);
  });

  useEffect(() => {
    const orderId = searchParams.get('order_id');
    if (!orderId && selectedOrder) {
      setSelectedOrder(null);
    }
  }, [searchParams, selectedOrder]);

  const closeModal = () => {
      setSearchParams({}, { replace: true });
      setSelectedOrder(null);
    };

  const getStatusStyle = (status: string) => {
    switch(status) {
      case 'delivered': return 'bg-green-100 text-green-700 border-green-200';
      case 'cancelled': return 'bg-red-100 text-red-700 border-red-200';
      case 'placed':
      case 'preparing': 
      case 'ready': return 'bg-orange-100 text-orange-700 border-orange-200';
      case 'out_for_delivery': return 'bg-blue-100 text-blue-700 border-blue-200';
      default: return 'bg-gray-100 text-gray-700 border-gray-200';
    }
  };

  const formatTime = (dateStr: string) => {
    return new Date(dateStr).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: true });
  };
  const formatDate = (dateStr: string) => {
    return new Date(dateStr).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
  };

  return (
    <div className="flex flex-col h-full bg-gray-50/50 p-4 md:p-6 pb-24 md:pb-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6 shrink-0">
        <div className="flex items-center gap-2.5">
          <div className="md:hidden w-8 h-8 bg-blue-600 rounded-lg flex items-center justify-center shadow-sm shadow-blue-500/30 shrink-0">
            <History className="w-5 h-5 text-white" />
          </div>
          <h2 className="text-xl md:text-2xl font-bold text-gray-800 tracking-tight">Order History</h2>
        </div>
        <Link
          to="/orders/report"
          className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-xl font-semibold text-sm hover:bg-blue-700 transition-colors shadow-sm shadow-blue-500/20"
        >
          <BarChart2 className="w-4 h-4" />
          Reports
        </Link>
        <div className="relative w-full md:w-80">
          <input
            type="text"
            placeholder="Search Order ID, name, or phone..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-10 pr-4 py-2.5 bg-white border border-gray-200 rounded-xl shadow-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all text-sm"
          />
          <Search className="w-4 h-4 text-gray-400 absolute left-3.5 top-3" />
        </div>
      </div>

      <div
        ref={scrollContainerRef}
        onScroll={handleContainerScroll}
        className="flex-1 overflow-y-auto hide-scrollbar"
      >
        {/* Mobile View: Cards */}
        <div className="md:hidden space-y-4">
          {loading ? (
             <div className="text-center py-12 text-gray-500">Loading orders...</div>
          ) : filteredOrders.length === 0 ? (
             <div className="text-center py-12 text-gray-500">No orders found.</div>
          ) : (
            filteredOrders.map((order) => (
              <div 
                key={order.id} 
                onClick={() => viewOrderDetails(order)}
                className="bg-white p-4 rounded-2xl shadow-sm border border-gray-100 active:scale-[0.98] transition-transform"
              >
                <div className="flex justify-between items-start mb-3">
                  <div>
                    <h3 className="font-bold text-gray-900 text-lg">Order #{order.order_number || getShortOrderId(order.id)}</h3>
                    <div className="flex items-center gap-1.5 text-xs text-gray-500 mt-0.5">
                      <Calendar className="w-3.5 h-3.5" />
                      {formatDate(order.created_at)} at {formatTime(order.created_at)}
                    </div>
                  </div>
                  <span className={`px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider rounded-md border ${getStatusStyle(order.status)}`}>
                    {order.status.replace(/_/g, ' ')}
                  </span>
                </div>
                
                <div className="flex justify-between items-end mt-4 pt-3 border-t border-gray-50">
                  <div className="flex flex-col gap-1">
                    <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider">{order.order_type.replace('_', ' ')}</span>
                    <span className="text-sm font-medium text-gray-700 truncate max-w-[150px]">
                      {order.customer?.name || order.customer_name || 'Walk-in Customer'}
                    </span>
                  </div>
                  <span className="font-black text-gray-900 text-lg">₹{order.grand_total}</span>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Desktop View: Table */}
        <div className="hidden md:block bg-white rounded-2xl shadow-sm border border-gray-200 overflow-hidden">
          <table className="w-full text-left border-collapse">
            <thead className="bg-gray-50/80 border-b border-gray-200">
              <tr>
                <th className="p-4 font-semibold text-gray-500 text-xs uppercase tracking-wider">Order ID</th>
                <th className="p-4 font-semibold text-gray-500 text-xs uppercase tracking-wider">Date & Time</th>
                <th className="p-4 font-semibold text-gray-500 text-xs uppercase tracking-wider">Customer</th>
                <th className="p-4 font-semibold text-gray-500 text-xs uppercase tracking-wider">Type</th>
                <th className="p-4 font-semibold text-gray-500 text-xs uppercase tracking-wider">Status</th>
                <th className="p-4 font-semibold text-gray-500 text-xs uppercase tracking-wider text-right">Amount</th>
                <th className="p-4 font-semibold text-gray-500 text-xs uppercase tracking-wider text-center">Action</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={7} className="p-8 text-center text-gray-500">Loading orders...</td></tr>
              ) : filteredOrders.length === 0 ? (
                <tr><td colSpan={7} className="p-8 text-center text-gray-500">No orders found.</td></tr>
              ) : (
                filteredOrders.map((order) => (
                  <tr key={order.id} className="border-b border-gray-50 hover:bg-gray-50/80 transition-colors">
                    <td className="p-4 font-bold text-gray-900">{order.order_number || getShortOrderId(order.id)}</td>
                    <td className="p-4 text-sm text-gray-600">
                      <div className="font-medium">{formatDate(order.created_at)}</div>
                      <div className="text-gray-400">{formatTime(order.created_at)}</div>
                    </td>
                    <td className="p-4">
                      <div className="font-medium text-gray-800">{order.customer?.name || order.customer_name || 'Walk-in'}</div>
                      {(order.customer?.phone || order.customer_phone) && (
                        <div className="text-xs text-gray-500">{order.customer?.phone || order.customer_phone}</div>
                      )}
                    </td>
                    <td className="p-4">
                      <span className="text-xs font-semibold text-gray-600 uppercase tracking-wider bg-gray-100 px-2 py-1 rounded-md">{order.order_type.replace('_', ' ')}</span>
                    </td>
                    <td className="p-4">
                      <span className={`px-2.5 py-1 text-xs font-bold uppercase tracking-wider rounded-md border ${getStatusStyle(order.status)}`}>
                        {order.status.replace(/_/g, ' ')}
                      </span>
                    </td>
                    <td className="p-4 text-right font-bold text-gray-900">₹{order.grand_total}</td>
                    <td className="p-4 text-center">
                      <button
                        onClick={() => viewOrderDetails(order)}
                        className="p-2 text-blue-600 hover:bg-blue-50 rounded-xl transition-colors"
                      >
                        <ExternalLink className="w-5 h-5" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Infinite Scroll Sentinel & Loading State */}
        <div ref={loadMoreRef} className="py-5 flex items-center justify-center">
          {loadingMore && (
            <div className="flex items-center gap-2 text-blue-600 font-semibold text-sm bg-white px-4 py-2 rounded-full shadow-sm border border-gray-100">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Loading more orders...</span>
            </div>
          )}
          {!loading && !loadingMore && !hasMore && orders.length > 0 && !searchQuery && (
            <p className="text-xs text-gray-400 font-medium">All {orders.length} orders loaded</p>
          )}
        </div>
      </div>

      {/* Expanded Order View Modal */}
      {selectedOrder && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex justify-center items-end md:items-center p-0 md:p-4 z-[60]">
          <div className="bg-gray-50 md:rounded-3xl w-full max-w-3xl shadow-2xl overflow-hidden flex flex-col h-[90vh] md:h-auto md:max-h-[90vh] rounded-t-3xl md:rounded-b-3xl transform transition-transform animate-in slide-in-from-bottom-4 md:slide-in-from-bottom-0 md:zoom-in-95 duration-200">
            
            {/* Modal Header */}
            <div className="bg-white p-5 md:p-6 border-b border-gray-100 flex justify-between items-start shrink-0 rounded-t-3xl md:rounded-none z-10 sticky top-0 shadow-sm">
              <div>
                <h3 className="text-2xl font-black text-gray-900 tracking-tight">Order #{selectedOrder.order_number || getShortOrderId(selectedOrder.id)}</h3>
                <p className="text-sm font-medium text-gray-500 mt-1 flex items-center gap-1.5">
                  <Calendar className="w-4 h-4" />
                  {formatDate(selectedOrder.created_at)} • {formatTime(selectedOrder.created_at)}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setShowOrderReceipt(true)}
                  className="flex items-center gap-1.5 px-3 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold transition-all shadow-sm active:scale-95"
                  title="View & Print Receipt"
                >
                  <Printer className="w-4 h-4" />
                  <span>Receipt</span>
                </button>
                <button onClick={closeModal} className="p-2 bg-gray-100 hover:bg-gray-200 text-gray-600 rounded-full transition-colors active:scale-95">
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Modal Content - Scrollable */}
            <div className="overflow-y-auto p-4 md:p-6 hide-scrollbar space-y-4 md:space-y-6">
              
              {/* Top Details Grid */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 md:gap-4">
                <div className="bg-white p-4 rounded-2xl shadow-sm border border-gray-100 flex flex-col items-center justify-center text-center">
                  <Package className="w-6 h-6 text-blue-500 mb-2" />
                  <span className="text-[10px] uppercase font-bold text-gray-400 tracking-wider">Status</span>
                  <span className={`text-xs font-bold mt-1 px-2 py-0.5 rounded-full ${getStatusStyle(selectedOrder.status)}`}>
                    {selectedOrder.status.replace(/_/g, ' ')}
                  </span>
                </div>
                <div className="bg-white p-4 rounded-2xl shadow-sm border border-gray-100 flex flex-col items-center justify-center text-center">
                  <ShoppingBag className="w-6 h-6 text-purple-500 mb-2" />
                  <span className="text-[10px] uppercase font-bold text-gray-400 tracking-wider">Type</span>
                  <span className="text-sm font-bold text-gray-800 mt-1 capitalize">{selectedOrder.order_type.replace('_', ' ')}</span>
                </div>
                <div className="bg-white p-4 rounded-2xl shadow-sm border border-gray-100 flex flex-col items-center justify-center text-center">
                  <BanknoteIcon className="w-6 h-6 text-green-500 mb-2" />
                  <span className="text-[10px] uppercase font-bold text-gray-400 tracking-wider">Total</span>
                  <span className="text-lg font-black text-gray-900 mt-1 leading-none">₹{selectedOrder.grand_total}</span>
                </div>
                <div className="bg-white p-4 rounded-2xl shadow-sm border border-gray-100 flex flex-col items-center justify-center text-center">
                  <MonitorSmartphoneIcon className="w-6 h-6 text-orange-500 mb-2" />
                  <span className="text-[10px] uppercase font-bold text-gray-400 tracking-wider">Source</span>
                  <span className="text-sm font-bold text-gray-800 mt-1 capitalize">{selectedOrder.source?.replace('_', ' ') || 'Unknown'}</span>
                </div>
              </div>

              {/* Order Items Receipt Style */}
              <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
                <div className="bg-gray-50/50 p-4 border-b border-gray-100 flex items-center gap-2">
                  <Receipt className="w-5 h-5 text-gray-500" />
                  <h4 className="font-bold text-gray-800 text-sm uppercase tracking-wider">Order Items</h4>
                </div>
                
                <div className="p-4">
                  {modalLoading ? (
                    <div className="text-center py-6 text-gray-400 text-sm font-medium">Loading items...</div>
                  ) : (
                    <div className="space-y-4">
<div className="flex flex-col">
{selectedOrderItems.map((item, idx) => (
                        <div key={idx} className="flex justify-between items-start border-b border-dashed border-gray-200 pb-3 mb-3 last:border-0 last:pb-0 last:mb-0">
                          <div className="flex gap-2.5">
                            <span className="font-semibold text-gray-800 bg-gray-100 text-xs px-1.5 py-0.5 rounded h-max">{item.quantity}x</span>
                            <div className="flex flex-col">
                              <span className="font-medium text-gray-900 text-sm leading-tight flex items-center gap-1.5">
                                {item.menu_items ? (
                                  <span className="text-[10px]">{item.menu_items.is_veg ? '🟩' : '🟥'}</span>
                                ) : (
                                  <span className="text-[10px] font-bold uppercase tracking-wider bg-red-50 text-red-600 px-1.5 py-0.5 rounded">Deleted</span>
                                )}
                                {item.menu_items?.name || item.item_name || 'deleted'}
                                {(item.is_takeaway ?? (selectedOrder.order_type === 'dine_out')) && (
                                  <span className="text-[10px] font-bold text-orange-600 bg-orange-50 px-1.5 py-0.5 rounded">(T)</span>
                                )}
                              </span>
                              <span className="text-xs text-gray-500 font-medium mt-0.5">₹{item.unit_price} each</span>
                            </div>
                          </div>
                          <span className="font-bold text-gray-900 text-sm">₹{item.total_price}</span>
                        </div>
))}</div>
<div className="mt-4 pt-4 space-y-2.5">
                        <div className="flex justify-between text-base font-black text-gray-900 pt-2 border-t border-gray-100">
                          <span>Grand Total</span>
                          <span>₹{selectedOrder.grand_total}</span>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Customer & Delivery Section */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5">
                  <h4 className="font-bold text-gray-800 text-sm uppercase tracking-wider mb-4 flex items-center gap-2">
                    <UserIcon className="w-5 h-5 text-blue-500" />
                    Customer Details
                  </h4>
                  {selectedOrder.customer || selectedOrder.customer_name || selectedOrder.customer_phone ? (
                    <div className="space-y-3">
                      <p className="font-bold text-gray-900 text-lg">
                        {selectedOrder.customer?.name || selectedOrder.customer_name || 'Walk-in Customer'}
                      </p>
                      {(selectedOrder.customer?.phone || selectedOrder.customer_phone) && (
                        <p className="text-gray-600 font-medium flex items-center gap-2 text-sm">
                          <Phone className="w-4 h-4 text-gray-400" />
                          {selectedOrder.customer?.phone || selectedOrder.customer_phone}
                        </p>
                      )}
                      {selectedOrder.order_type === 'delivery' && (
                        <div className="flex items-start gap-2 mt-2 pt-3 border-t border-gray-50">
                          <MapPin className="w-4 h-4 text-red-500 mt-0.5 shrink-0" />
                          <p className="text-gray-600 text-sm font-medium leading-tight">
                            {selectedOrder.delivery_address || 'No address provided'}
                          </p>
                        </div>
                      )}
                    </div>
                  ) : (
                    <p className="text-gray-500 italic text-sm font-medium">Walk-in Customer</p>
                  )}
                </div>

                {selectedOrder.order_type === 'delivery' && (
                  <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5">
                    <h4 className="font-bold text-gray-800 text-sm uppercase tracking-wider mb-4 flex items-center gap-2">
                      <Bike className="w-5 h-5 text-purple-500" />
                      Delivery Partner
                    </h4>
                    {selectedOrder.partner ? (
                      <div className="space-y-3">
                        <p className="font-bold text-gray-900 text-lg">{selectedOrder.partner.name}</p>
                        <p className="text-gray-600 font-medium flex items-center gap-2 text-sm">
                          <Phone className="w-4 h-4 text-gray-400" />
                          {selectedOrder.partner.phone_number}
                        </p>
                        <div className="grid grid-cols-2 gap-2 mt-3 pt-3 border-t border-gray-50">
                          <div className="bg-gray-50 rounded-lg p-2 text-center">
                            <p className="text-[10px] uppercase font-bold text-gray-400">Commission</p>
                            <p className="text-sm font-bold text-purple-700">₹{selectedOrder.partner_commission || 0}</p>
                          </div>
                          <div className="bg-gray-50 rounded-lg p-2 text-center">
                            <p className="text-[10px] uppercase font-bold text-gray-400">App Fee</p>
                            <p className="text-sm font-bold text-blue-700">₹{selectedOrder.owner_platform_fee || 0}</p>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="h-full flex flex-col justify-center items-center text-center pb-4">
                        <div className="w-10 h-10 bg-gray-50 rounded-full flex items-center justify-center mb-2">
                          <Truck className="w-5 h-5 text-gray-300" />
                        </div>
                        <p className="text-gray-500 font-medium text-sm">No partner assigned yet</p>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Map View */}
              {selectedOrder.order_type === 'delivery' && mapKey && (
                <LiveDeliveryMap
                  orderId={selectedOrder.id}
                  status={selectedOrder.status}
                  apiKey={mapKey}
                  initialLat={selectedOrder.partner?.current_lat}
                  initialLng={selectedOrder.partner?.current_lng}
                  customerLat={selectedOrder.delivery_lat}
                  customerLng={selectedOrder.delivery_lng}
                  hasPartner={!!selectedOrder.delivery_partner_id}
                />
              )}
            </div>
          </div>
        </div>
      )}

      {showOrderReceipt && selectedOrder && (
        <ReceiptModal
          data={{
            orderId: selectedOrder.order_number ? `#${selectedOrder.order_number}` : `#${getShortOrderId(selectedOrder.id)}`,
            createdAt: selectedOrder.created_at,
            orderType: selectedOrder.order_type,
            paymentMethod: selectedOrder.payments?.[0]?.payment_method || (selectedOrder.order_type === 'delivery' ? 'upi' : 'cash'),
            customerName: selectedOrder.customer?.name || selectedOrder.customer_name || null,
            customerPhone: selectedOrder.customer?.phone || selectedOrder.customer_phone || null,
            items: selectedOrderItems.map(item => ({
              id: item.id,
              name: item.menu_items?.name || item.item_name || 'deleted',
              price: item.unit_price,
              quantity: item.quantity,
              isTakeaway: Boolean(item.is_takeaway ?? (selectedOrder.order_type === 'dine_out')),
            })),
            total: selectedOrderItems.reduce((s, i) => s + (i.unit_price * i.quantity), 0),
            packagingFee:
              selectedOrder.packaging_fee !== undefined && selectedOrder.packaging_fee !== null
                ? Number(selectedOrder.packaging_fee)
                : Math.max(0, Number((selectedOrder.grand_total - selectedOrderItems.reduce((s, i) => s + (i.unit_price * i.quantity), 0)).toFixed(2))),
            takeawayCount: selectedOrderItems
              .filter(item => Boolean(item.is_takeaway ?? (selectedOrder.order_type === 'dine_out')))
              .reduce((s, i) => s + i.quantity, 0),
            grandTotal: selectedOrder.grand_total,
            totalItems: selectedOrderItems.reduce((s, i) => s + i.quantity, 0),
          }}
          onClose={() => setShowOrderReceipt(false)}
        />
      )}
    </div>
  );
}

// Icon Helpers
function BanknoteIcon(props: any) { return <svg {...props} xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect width="20" height="12" x="2" y="6" rx="2"/><circle cx="12" cy="12" r="2"/><path d="M6 12h.01M18 12h.01"/></svg>; }
function MonitorSmartphoneIcon(props: any) { return <svg {...props} xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 8V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h8"/><path d="M10 19v-3.96 3.15"/><path d="M7 19h5"/><rect width="6" height="10" x="16" y="12" rx="2"/></svg>; }
function UserIcon(props: any) { return <svg {...props} xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>; }



