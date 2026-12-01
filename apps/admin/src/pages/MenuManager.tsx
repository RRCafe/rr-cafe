import { useEffect, useState, useCallback } from 'react';
import { supabase } from '../lib/supabase';
import { CACHE_KEYS, getCached, setCached } from '../lib/offlineCache';
import { UtensilsCrossed, Plus, Trash2, X, Image as ImageIcon, Pencil, Check, Search, Camera, Upload } from 'lucide-react';
import { ConfirmModal } from '../components/ConfirmModal';
import { CustomDropdown } from '../components/CustomDropdown';

interface MenuItem {
  id: string;
  name: string;
  price: number;
  is_veg: boolean;
  business_type: string;
  is_available: boolean;
  image_url: string | null;
}

const BUSINESS_TYPES = ['cafe', 'ice cream'];
const STORAGE_BUCKET = 'menu-items';
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

function validateImageFile(file: File): string | null {
  if (!file.type.startsWith('image/')) {
    return 'Please select a valid image file (PNG, JPG, WEBP, or GIF).';
  }
  if (file.size > MAX_IMAGE_BYTES) {
    return 'Image size must be 5MB or less.';
  }
  return null;
}

function buildMenuImageFileName(itemName: string, file: File): string {
  const slug = itemName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'menu-item';

  const rawExt = file.name.includes('.') ? file.name.split('.').pop() : '';
  let ext = (rawExt || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!ext) {
    const mimeExt = file.type.split('/')[1]?.split('+')[0]?.toLowerCase() || 'jpg';
    ext = mimeExt === 'jpeg' ? 'jpg' : mimeExt;
  }

  const rand = Math.random().toString(36).slice(2, 7);
  return `${slug}-${Date.now()}-${rand}.${ext}`;
}

function extractStoragePathFromUrl(imageUrl: string | null): string | null {
  if (!imageUrl) return null;
  const marker = `/storage/v1/object/public/${STORAGE_BUCKET}/`;
  const idx = imageUrl.indexOf(marker);
  let path = idx !== -1 ? imageUrl.slice(idx + marker.length) : imageUrl.split('/').pop() || '';
  path = path.split('?')[0].trim();
  if (!path) return null;
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

export default function MenuManager() {
  const [items, setItems] = useState<MenuItem[]>(() => getCached(CACHE_KEYS.MENU_ITEMS, []));
  const [loading, setLoading] = useState(() => getCached(CACHE_KEYS.MENU_ITEMS, []).length === 0);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Add Item Form state
  const [newItemName, setNewItemName] = useState('');
  const [newItemPrice, setNewItemPrice] = useState('');
  const [newItemVeg, setNewItemVeg] = useState(true);
  const [newItemBusiness, setNewItemBusiness] = useState('cafe');
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Edit Existing Item Image Modal state
  const [editingImageItem, setEditingImageItem] = useState<MenuItem | null>(null);
  const [editImageFile, setEditImageFile] = useState<File | null>(null);
  const [editPreviewUrl, setEditPreviewUrl] = useState<string | null>(null);
  const [isUpdatingImage, setIsUpdatingImage] = useState(false);

  // UI states
  const [modalConfig, setModalConfig] = useState({ isOpen: false, title: '', message: '', isError: false });
  const [editingPriceId, setEditingPriceId] = useState<string | null>(null);
  const [editingPriceValue, setEditingPriceValue] = useState<string>('');
  const [confirmDelete, setConfirmDelete] = useState<{ id: string; name: string; imageUrl: string | null } | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const fetchItems = useCallback(async () => {
    const { data, error } = await supabase.from('menu_items').select('*').order('name');
    if (!error && data) {
      setItems(data);
      setCached(CACHE_KEYS.MENU_ITEMS, data);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    fetchItems();
  }, [fetchItems]);

  // Revoke temporary blob object URLs on change/unmount
  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  useEffect(() => {
    return () => {
      if (editPreviewUrl && editPreviewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(editPreviewUrl);
      }
    };
  }, [editPreviewUrl]);

  const handleSavePrice = async (id: string) => {
    const newPrice = parseFloat(editingPriceValue);
    if (isNaN(newPrice) || newPrice < 0) {
      setModalConfig({ isOpen: true, title: 'Error', message: 'Invalid price', isError: true });
      return;
    }

    const { error } = await supabase.from('menu_items').update({ price: newPrice }).eq('id', id);
    if (!error) {
      setEditingPriceId(null);
      fetchItems();
    } else {
      setModalConfig({ isOpen: true, title: 'Error', message: 'Failed to update price: ' + error.message, isError: true });
    }
  };

  const toggleAvailability = async (id: string, currentStatus: boolean) => {
    const { error } = await supabase.from('menu_items').update({ is_available: !currentStatus }).eq('id', id);
    if (error) {
      setModalConfig({ isOpen: true, title: 'Error', message: 'Failed to update availability: ' + error.message, isError: true });
      return;
    }
    fetchItems();
  };

  const deleteItem = async (id: string, imageUrl: string | null) => {
    setIsDeleting(true);
    try {
      const { data, error } = await supabase.rpc('delete_menu_item_safe', { p_item_id: id });
      if (error) throw error;

      const resultRow = Array.isArray(data) ? data[0] : data;
      const deletedImageUrl = resultRow?.image_url || imageUrl;
      const storagePath = extractStoragePathFromUrl(deletedImageUrl);
      if (storagePath) {
        const { error: storageErr } = await supabase.storage.from(STORAGE_BUCKET).remove([storagePath]);
        if (storageErr) {
          console.warn('Could not delete menu item image from storage:', storageErr);
        }
      }

      await fetchItems();
      setModalConfig({
        isOpen: true,
        title: 'Deleted',
        message: 'Menu item removed successfully. Any past order history for this item is marked as "deleted".',
        isError: false,
      });
    } catch (err: any) {
      console.error('Failed to delete menu item:', err);
      setModalConfig({
        isOpen: true,
        title: 'Delete Failed',
        message: 'Could not delete menu item: ' + (err.message || 'Unknown error'),
        isError: true,
      });
    } finally {
      setIsDeleting(false);
    }
  };

  const handleImageChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      const file = e.target.files[0];
      const errMsg = validateImageFile(file);
      if (errMsg) {
        setModalConfig({ isOpen: true, title: 'Invalid Image', message: errMsg, isError: true });
        return;
      }
      setImageFile(file);
      setPreviewUrl(URL.createObjectURL(file));
    }
  };

  const openEditImageModal = (item: MenuItem) => {
    setEditingImageItem(item);
    setEditImageFile(null);
    setEditPreviewUrl(item.image_url);
  };

  const closeEditImageModal = () => {
    setEditingImageItem(null);
    setEditImageFile(null);
    setEditPreviewUrl(null);
  };

  const handleEditImageFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      const file = e.target.files[0];
      const errMsg = validateImageFile(file);
      if (errMsg) {
        setModalConfig({ isOpen: true, title: 'Invalid Image', message: errMsg, isError: true });
        return;
      }
      setEditImageFile(file);
      setEditPreviewUrl(URL.createObjectURL(file));
    }
  };

  const handleSaveItemImage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingImageItem || !editImageFile) return;

    setIsUpdatingImage(true);
    const newFileName = buildMenuImageFileName(editingImageItem.name, editImageFile);

    try {
      const { error: uploadError } = await supabase.storage
        .from(STORAGE_BUCKET)
        .upload(newFileName, editImageFile, {
          contentType: editImageFile.type,
          upsert: false,
        });

      if (uploadError) throw uploadError;

      const { data: urlData } = supabase.storage.from(STORAGE_BUCKET).getPublicUrl(newFileName);
      const newPublicUrl = urlData.publicUrl;

      const { error: updateError } = await supabase
        .from('menu_items')
        .update({ image_url: newPublicUrl })
        .eq('id', editingImageItem.id);

      if (updateError) {
        // Rollback uploaded file to prevent orphaned storage objects
        await supabase.storage.from(STORAGE_BUCKET).remove([newFileName]);
        throw updateError;
      }

      // Remove old image from storage if replacing an existing one
      const oldStoragePath = extractStoragePathFromUrl(editingImageItem.image_url);
      if (oldStoragePath && oldStoragePath !== newFileName) {
        const { error: removeOldError } = await supabase.storage.from(STORAGE_BUCKET).remove([oldStoragePath]);
        if (removeOldError) {
          console.warn('Previous image cleanup skipped:', removeOldError);
        }
      }

      closeEditImageModal();
      await fetchItems();
      setModalConfig({
        isOpen: true,
        title: 'Success',
        message: 'Menu item image updated successfully!',
        isError: false,
      });
    } catch (err: any) {
      console.error('Failed to update item image:', err);
      setModalConfig({
        isOpen: true,
        title: 'Upload Failed',
        message: 'Could not update image: ' + (err.message || 'Unknown error'),
        isError: true,
      });
    } finally {
      setIsUpdatingImage(false);
    }
  };

  const handleAddItem = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);

    let publicImageUrl: string | null = null;
    let uploadedFileName: string | null = null;

    try {
      if (imageFile) {
        uploadedFileName = buildMenuImageFileName(newItemName, imageFile);
        const { error: uploadError } = await supabase.storage
          .from(STORAGE_BUCKET)
          .upload(uploadedFileName, imageFile, {
            contentType: imageFile.type,
            upsert: false,
          });

        if (uploadError) throw uploadError;

        const { data } = supabase.storage.from(STORAGE_BUCKET).getPublicUrl(uploadedFileName);
        publicImageUrl = data.publicUrl;
      }

      const { error } = await supabase.from('menu_items').insert({
        name: newItemName.trim(),
        price: parseFloat(newItemPrice),
        is_veg: newItemVeg,
        business_type: newItemBusiness,
        is_available: true,
        image_url: publicImageUrl,
      });

      if (error) {
        if (uploadedFileName) {
          await supabase.storage.from(STORAGE_BUCKET).remove([uploadedFileName]);
        }
        throw error;
      }

      setModalConfig({ isOpen: true, title: 'Success', message: 'Menu item added successfully!', isError: false });
      setIsModalOpen(false);
      setNewItemName('');
      setNewItemPrice('');
      setNewItemVeg(true);
      setNewItemBusiness('cafe');
      setImageFile(null);
      setPreviewUrl(null);
      await fetchItems();
    } catch (err: any) {
      console.error(err);
      setModalConfig({ isOpen: true, title: 'Error', message: 'Error adding item: ' + (err.message || 'Unknown error'), isError: true });
    } finally {
      setIsSubmitting(false);
    }
  };

  const filteredItems = items.filter(i => i.name.toLowerCase().includes(searchQuery.toLowerCase()));

  return (
    <div className="flex flex-col h-full bg-gray-50/50 p-4 md:p-6 pb-24 md:pb-6">
      <div className="flex justify-between items-center mb-6 shrink-0">
        <div className="flex items-center gap-2.5">
          <div className="md:hidden w-8 h-8 bg-blue-600 rounded-lg flex items-center justify-center shadow-sm shadow-blue-500/30 shrink-0">
            <UtensilsCrossed className="w-5 h-5 text-white" />
          </div>
          <h2 className="text-xl md:text-2xl font-bold text-gray-800 tracking-tight">Menu Manager</h2>
        </div>
        <button
          onClick={() => setIsModalOpen(true)}
          className="flex items-center gap-2 bg-blue-600 text-white px-4 py-2.5 rounded-xl font-bold shadow-sm shadow-blue-500/30 hover:bg-blue-500 transition-all active:scale-95 text-sm md:text-base"
        >
          <Plus className="w-5 h-5" />
          <span className="hidden sm:inline">Add Item</span>
          <span className="sm:hidden">Add</span>
        </button>
      </div>

      <div className="bg-white border border-gray-200/60 shadow-sm rounded-2xl p-3 mb-6 shrink-0 flex items-center focus-within:ring-2 focus-within:ring-blue-500/20 focus-within:border-blue-500 transition-all">
        <Search className="w-5 h-5 text-gray-400 ml-2" />
        <input
          type="text"
          placeholder="Search menu items..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="flex-1 bg-transparent border-none outline-none px-3 py-1 text-gray-700 placeholder-gray-400"
        />
        {searchQuery && (
          <button onClick={() => setSearchQuery('')} className="p-1 text-gray-400 hover:text-gray-600">
            <X className="w-5 h-5" />
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto hide-scrollbar">
        {/* Mobile View: Cards */}
        <div className="md:hidden space-y-4">
          {loading ? (
            <div className="text-center py-12 text-gray-500">Loading...</div>
          ) : filteredItems.length === 0 ? (
            <div className="text-center py-12 text-gray-500">No items found.</div>
          ) : (
            filteredItems.map(item => (
              <div key={item.id} className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100 flex gap-4">
                <button
                  type="button"
                  onClick={() => openEditImageModal(item)}
                  title={item.image_url ? 'Change item image' : 'Add item image'}
                  className="relative w-20 h-20 rounded-xl shrink-0 overflow-hidden border border-gray-100 group/img focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                >
                  {item.image_url ? (
                    <img src={item.image_url} alt={item.name} className="w-full h-full object-cover" />
                  ) : (
                    <div className="w-full h-full bg-gray-50 flex flex-col items-center justify-center text-gray-400 gap-1">
                      <ImageIcon className="w-6 h-6" />
                      <span className="text-[9px] font-semibold">Add Image</span>
                    </div>
                  )}
                  <div className="absolute bottom-1 right-1 bg-black/60 text-white p-1 rounded-md">
                    <Camera className="w-3 h-3" />
                  </div>
                </button>
                <div className="flex-1 flex flex-col justify-center min-w-0">
                  <div className="flex items-start justify-between gap-2 mb-1">
                    <h3 className="font-bold text-gray-900 truncate leading-tight flex items-center gap-1.5">
                      <span className="text-xs">{item.is_veg ? '🟩' : '🟥'}</span>
                      {item.name}
                    </h3>
                    <button
                      onClick={() => toggleAvailability(item.id, item.is_available)}
                      className={`px-2.5 py-1 rounded-md text-[10px] font-bold uppercase tracking-wider shrink-0 transition-colors ${item.is_available ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}
                    >
                      {item.is_available ? 'In Stock' : 'Out'}
                    </button>
                  </div>

                  <div className="flex items-center gap-2 mb-3">
                    <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider bg-gray-100 px-2 py-0.5 rounded-md">{item.business_type}</span>
                  </div>

                  <div className="flex items-center justify-between mt-auto">
                    {editingPriceId === item.id ? (
                      <div className="flex items-center gap-1 bg-gray-50 rounded-lg p-1">
                        <span className="text-gray-500 text-sm font-medium pl-2">₹</span>
                        <input
                          type="number"
                          autoFocus
                          value={editingPriceValue}
                          onChange={(e) => setEditingPriceValue(e.target.value)}
                          className="w-16 bg-transparent outline-none text-sm font-bold text-gray-900"
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') handleSavePrice(item.id);
                            if (e.key === 'Escape') setEditingPriceId(null);
                          }}
                        />
                        <button onClick={() => handleSavePrice(item.id)} className="p-1 bg-blue-600 text-white rounded-md">
                          <Check className="w-3 h-3" />
                        </button>
                      </div>
                    ) : (
                      <div className="font-black text-gray-900 text-lg flex items-center gap-2">
                        ₹{item.price}
                        <button onClick={() => { setEditingPriceValue(item.price.toString()); setEditingPriceId(item.id); }} className="text-blue-500 p-1 hover:bg-blue-50 rounded-md">
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}

                    <button onClick={() => setConfirmDelete({ id: item.id, name: item.name, imageUrl: item.image_url })} className="p-2 text-gray-400 hover:text-red-500 bg-gray-50 rounded-lg transition-colors">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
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
                <th className="p-4 font-semibold text-gray-500 text-sm uppercase tracking-wider w-20 text-center">Image</th>
                <th className="p-4 font-semibold text-gray-500 text-sm uppercase tracking-wider">Item Name</th>
                <th className="p-4 font-semibold text-gray-500 text-sm uppercase tracking-wider">Price</th>
                <th className="p-4 font-semibold text-gray-500 text-sm uppercase tracking-wider">Business Type</th>
                <th className="p-4 font-semibold text-gray-500 text-sm uppercase tracking-wider">Available</th>
                <th className="p-4 font-semibold text-gray-500 text-sm uppercase tracking-wider text-right pr-6">Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={6} className="p-8 text-center text-gray-500">Loading menu items...</td></tr>
              ) : filteredItems.length === 0 ? (
                <tr><td colSpan={6} className="p-8 text-center text-gray-500">No items found</td></tr>
              ) : (
                filteredItems.map((item) => (
                  <tr key={item.id} className="border-b border-gray-100 hover:bg-gray-50/80 transition-colors group">
                    <td className="p-4 flex justify-center">
                      <button
                        type="button"
                        onClick={() => openEditImageModal(item)}
                        title={item.image_url ? 'Click to replace image' : 'Click to add image'}
                        className="relative w-12 h-12 rounded-xl overflow-hidden shadow-sm border border-gray-200/70 group/img cursor-pointer focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                      >
                        {item.image_url ? (
                          <img src={item.image_url} alt={item.name} className="w-full h-full object-cover" />
                        ) : (
                          <div className="w-full h-full bg-gray-100 flex items-center justify-center text-gray-400">
                            <ImageIcon size={20} />
                          </div>
                        )}
                        <div className="absolute inset-0 bg-black/45 opacity-0 group-hover/img:opacity-100 transition-opacity flex items-center justify-center text-white">
                          <Camera className="w-4 h-4" />
                        </div>
                      </button>
                    </td>
                    <td className="p-4">
                      <div className="flex items-center gap-3">
                        <span className="text-sm bg-white shadow-sm p-1 rounded-md">{item.is_veg ? '🟩' : '🟥'}</span>
                        <span className="font-bold text-gray-800">{item.name}</span>
                      </div>
                    </td>
                    <td className="p-4 text-gray-700 font-medium">
                      {editingPriceId === item.id ? (
                        <div className="flex items-center gap-2">
                          <span className="text-gray-500 font-bold">₹</span>
                          <input
                            type="number"
                            autoFocus
                            value={editingPriceValue}
                            onChange={(e) => setEditingPriceValue(e.target.value)}
                            className="w-20 px-3 py-1.5 border-2 border-blue-500 rounded-lg text-sm font-bold focus:outline-none"
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') handleSavePrice(item.id);
                              if (e.key === 'Escape') setEditingPriceId(null);
                            }}
                          />
                        </div>
                      ) : (
                        <div className="flex items-center gap-2 group/price cursor-pointer w-max" onClick={() => { setEditingPriceValue(item.price.toString()); setEditingPriceId(item.id); }}>
                          <span>₹{item.price}</span>
                          <Pencil className="w-3.5 h-3.5 text-gray-300 group-hover/price:text-blue-500 transition-colors" />
                        </div>
                      )}
                    </td>
                    <td className="p-4">
                      <span className="px-3 py-1 bg-gray-100 text-gray-600 font-bold text-xs uppercase tracking-wider rounded-lg">
                        {item.business_type}
                      </span>
                    </td>
                    <td className="p-4">
                      <button
                        onClick={() => toggleAvailability(item.id, item.is_available)}
                        className={`px-3 py-1 rounded-lg text-xs font-bold uppercase tracking-wider transition-all active:scale-95 ${
                          item.is_available ? 'bg-green-100 text-green-700 hover:bg-green-200' : 'bg-red-100 text-red-700 hover:bg-red-200'
                        }`}
                      >
                        {item.is_available ? 'Available' : 'Out of Stock'}
                      </button>
                    </td>
                    <td className="p-4 text-right pr-6">
                      <button
                        onClick={() => setConfirmDelete({ id: item.id, name: item.name, imageUrl: item.image_url })}
                        className="p-2 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded-xl transition-all opacity-0 group-hover:opacity-100"
                      >
                        <Trash2 className="w-5 h-5" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add Item Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-3xl w-full max-w-md shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="p-6 border-b border-gray-100 flex justify-between items-center shrink-0 bg-gray-50/50">
              <h3 className="text-xl font-bold text-gray-900">Add New Menu Item</h3>
              <button onClick={() => setIsModalOpen(false)} className="p-2 hover:bg-gray-200 rounded-full transition-colors text-gray-500">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleAddItem} className="p-6 overflow-y-auto hide-scrollbar space-y-5">
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-2">Item Name</label>
                <input
                  type="text"
                  required
                  value={newItemName}
                  onChange={(e) => setNewItemName(e.target.value)}
                  className="w-full px-4 py-3 border border-gray-200 rounded-xl focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none transition-all"
                  placeholder="e.g. Masala Dosa"
                />
              </div>

              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-2">Price (₹)</label>
                <input
                  type="number"
                  required
                  min="0"
                  step="0.01"
                  value={newItemPrice}
                  onChange={(e) => setNewItemPrice(e.target.value)}
                  className="w-full px-4 py-3 border border-gray-200 rounded-xl focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none transition-all"
                  placeholder="0.00"
                />
              </div>

              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-2">Dietary Type</label>
                <div className="grid grid-cols-2 gap-3 bg-gray-50 p-1.5 rounded-xl">
                  <button
                    type="button"
                    onClick={() => setNewItemVeg(true)}
                    className={`py-2.5 flex justify-center items-center gap-2 rounded-lg text-sm font-bold transition-all ${newItemVeg ? 'bg-white text-green-700 shadow-sm border border-gray-200' : 'text-gray-500 hover:text-gray-700'}`}
                  >
                    🟩 Veg
                  </button>
                  <button
                    type="button"
                    onClick={() => setNewItemVeg(false)}
                    className={`py-2.5 flex justify-center items-center gap-2 rounded-lg text-sm font-bold transition-all ${!newItemVeg ? 'bg-white text-red-700 shadow-sm border border-gray-200' : 'text-gray-500 hover:text-gray-700'}`}
                  >
                    🟥 Non-Veg
                  </button>
                </div>
              </div>

              {/* Custom Smooth Dropdown for Business Type */}
              <CustomDropdown
                label="Business Type"
                value={newItemBusiness}
                onChange={setNewItemBusiness}
                options={BUSINESS_TYPES.map(type => ({ value: type, label: type }))}
              />

              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-2">Image (Optional)</label>
                <div className="mt-1 flex justify-center px-6 pt-5 pb-6 border-2 border-gray-300 border-dashed rounded-xl hover:border-blue-400 transition-colors bg-gray-50/50 relative overflow-hidden h-40">
                  {previewUrl ? (
                    <div className="absolute inset-0 w-full h-full bg-black/5 flex items-center justify-center group">
                      <img src={previewUrl} alt="Preview" className="w-full h-full object-cover" />
                      <button
                        type="button"
                        onClick={(e) => { e.preventDefault(); setImageFile(null); setPreviewUrl(null); }}
                        className="absolute top-2 right-2 bg-white/90 backdrop-blur-sm p-1.5 rounded-full text-gray-700 hover:bg-red-50 hover:text-red-600 shadow-sm transition-colors z-10"
                      >
                        <X className="w-5 h-5" />
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-1 text-center flex flex-col justify-center">
                      <ImageIcon className="mx-auto h-12 w-12 text-gray-400" />
                      <div className="flex text-sm text-gray-600">
                        <label htmlFor="file-upload" className="relative cursor-pointer rounded-md font-medium text-blue-600 hover:text-blue-500 focus-within:outline-none">
                          <span>Upload a file</span>
                          <input id="file-upload" name="file-upload" type="file" accept="image/*" className="sr-only" onChange={handleImageChange} />
                        </label>
                        <p className="pl-1">or drag and drop</p>
                      </div>
                      <p className="text-xs text-gray-500">PNG, JPG, WEBP up to 5MB</p>
                    </div>
                  )}
                </div>
              </div>

              <div className="pt-4 mt-2 border-t border-gray-100">
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full flex justify-center items-center py-3.5 px-4 border border-transparent rounded-xl shadow-sm text-base font-bold text-white bg-blue-600 hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-blue-500 disabled:opacity-50 transition-all"
                >
                  {isSubmitting ? (
                    <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  ) : (
                    'Add Item to Menu'
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Update Existing Item Image Modal */}
      {editingImageItem && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-3xl w-full max-w-md shadow-2xl overflow-hidden flex flex-col">
            <div className="p-5 px-6 border-b border-gray-100 flex justify-between items-center bg-gray-50/60">
              <div className="min-w-0 pr-3">
                <h3 className="text-lg font-bold text-gray-900">
                  {editingImageItem.image_url ? 'Update Item Image' : 'Add Item Image'}
                </h3>
                <p className="text-xs text-gray-500 font-medium truncate mt-0.5">{editingImageItem.name}</p>
              </div>
              <button
                type="button"
                onClick={closeEditImageModal}
                disabled={isUpdatingImage}
                className="p-2 hover:bg-gray-200 rounded-full transition-colors text-gray-500 shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveItemImage} className="p-6 space-y-5">
              <div className="flex justify-center border-2 border-gray-200 border-dashed rounded-2xl bg-gray-50/50 relative overflow-hidden h-52">
                {editPreviewUrl ? (
                  <img src={editPreviewUrl} alt={editingImageItem.name} className="w-full h-full object-cover" />
                ) : (
                  <div className="flex flex-col items-center justify-center text-gray-400 gap-2">
                    <ImageIcon className="w-12 h-12" />
                    <span className="text-xs font-medium">No image uploaded yet</span>
                  </div>
                )}
              </div>

              <label
                htmlFor="edit-item-image-upload"
                className="w-full flex items-center justify-center gap-2 py-3 px-4 rounded-xl border border-blue-200 bg-blue-50/70 hover:bg-blue-100/70 text-blue-700 font-bold text-sm cursor-pointer transition-colors"
              >
                <Upload className="w-4 h-4" />
                <span>{editImageFile ? 'Choose Different Image' : editingImageItem.image_url ? 'Select New Image to Replace' : 'Select Image to Upload'}</span>
                <input
                  id="edit-item-image-upload"
                  type="file"
                  accept="image/*"
                  className="sr-only"
                  onChange={handleEditImageFileChange}
                />
              </label>

              <p className="text-[11px] text-gray-400 text-center">PNG, JPG, WEBP up to 5MB</p>

              <div className="flex gap-3 pt-2 border-t border-gray-100">
                <button
                  type="button"
                  onClick={closeEditImageModal}
                  disabled={isUpdatingImage}
                  className="flex-1 py-3 rounded-xl font-bold text-sm text-gray-600 bg-gray-100 hover:bg-gray-200 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!editImageFile || isUpdatingImage}
                  className="flex-1 flex items-center justify-center gap-2 py-3 rounded-xl font-bold text-sm text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 transition-all shadow-sm"
                >
                  {isUpdatingImage ? (
                    <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  ) : (
                    editingImageItem.image_url ? 'Replace Image' : 'Save Image'
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      <ConfirmModal
        isOpen={!!confirmDelete}
        title="Delete Item"
        message={`Are you sure you want to delete "${confirmDelete?.name || 'this item'}"? Existing order records will be preserved and labeled "deleted".`}
        onConfirm={() => {
          if (confirmDelete && !isDeleting) {
            const target = confirmDelete;
            setConfirmDelete(null);
            deleteItem(target.id, target.imageUrl);
          }
        }}
        onCancel={() => setConfirmDelete(null)}
        isDestructive={true}
        confirmText="Delete"
      />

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
    </div>
  );
}
