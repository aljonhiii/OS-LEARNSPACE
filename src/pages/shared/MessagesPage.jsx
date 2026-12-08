import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  Search, Send, Paperclip, Smile, Info, X, FileText, Image as ImageIcon,
  MessageCircle, SquarePen, Check, CheckCheck, BookOpen, Download, Eye,
  ArrowLeft, ThumbsUp, Loader2, Sparkles
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useRealtime } from '../../context/RealtimeContext';
import PdfPreviewModal, { withAuthToken } from '../../components/common/PdfPreviewModal';

const QUICK_EMOJIS = ['👍', '❤️', '😂', '🎉', '🙏', '📚', '✅', '🔥', '💡', '👏', '😊', '🤔'];

function formatRelativeTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const now = new Date();
  const diffSec = Math.floor((now - d) / 1000);
  if (diffSec < 45) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h`;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function formatMessageTime(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

function formatDateDivider(iso) {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

function isImageMimeOrName(mime, name) {
  return (
    String(mime || '').startsWith('image/') ||
    /\.(png|jpe?g|webp|gif)$/i.test(String(name || ''))
  );
}

function inferExtType(name, mime) {
  if (isImageMimeOrName(mime, name)) return 'image';
  const ext = String(name || '').split('.').pop()?.toLowerCase();
  if (ext === 'pptx' || ext === 'ppt') return 'pptx';
  if (ext === 'pdf') return 'pdf';
  return ext || 'doc';
}

const DEFAULT_AVATAR = 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150';

export default function MessagesPage({ initialPeerId = null, onConsumeInitialPeer }) {
  const { currentUser } = useAuth();
  const { connected, onlineUserIds, subscribeMessageEvent, refreshUnreadCount } = useRealtime();

  const [conversations, setConversations] = useState([]);
  const [contacts, setContacts] = useState([]);
  const [loadingList, setLoadingList] = useState(true);

  const [activeConvId, setActiveConvId] = useState(null);
  const [activeConvMeta, setActiveConvMeta] = useState(null);
  const [messages, setMessages] = useState([]);
  const [sharedCourses, setSharedCourses] = useState([]);
  const [loadingThread, setLoadingThread] = useState(false);

  // Messenger UI controls
  const [searchQuery, setSearchQuery] = useState('');
  const [showInfoPanel, setShowInfoPanel] = useState(true);
  const [composeModalOpen, setComposeModalOpen] = useState(false);
  const [contactSearch, setContactSearch] = useState('');
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);

  // Composer State
  const [draftText, setDraftText] = useState('');
  const [attachmentFile, setAttachmentFile] = useState(null);
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Real-time typing indicators: { [convId]: true }
  const [typingMap, setTypingMap] = useState({});

  // Attachment preview modal
  const [previewFile, setPreviewFile] = useState(null);

  const messagesEndRef = useRef(null);
  const fileInputRef = useRef(null);
  const typingStopTimerRef = useRef(null);
  const lastTypingSentRef = useRef(0);
  const activeConvIdRef = useRef(null);

  useEffect(() => {
    activeConvIdRef.current = activeConvId;
  }, [activeConvId]);

  const onlineSet = useMemo(() => new Set(onlineUserIds.map((id) => Number(id))), [onlineUserIds]);

  const isOnline = useCallback(
    (userId, fallback = false) => onlineSet.has(Number(userId)) || Boolean(fallback),
    [onlineSet]
  );

  // Load conversations & contacts directory
  const loadSidebarData = useCallback(async () => {
    try {
      const token = localStorage.getItem('learnspace_token');
      const headers = { Authorization: `Bearer ${token}` };
      const [convRes, contactRes] = await Promise.all([
        fetch('/api/messages/conversations', { headers }),
        fetch('/api/messages/contacts', { headers })
      ]);
      if (convRes.ok) {
        const list = await convRes.json();
        setConversations(list);
      }
      if (contactRes.ok) {
        setContacts(await contactRes.json());
      }
    } catch (err) {
      console.error('Failed to load Messenger data:', err);
    } finally {
      setLoadingList(false);
    }
  }, []);

  useEffect(() => {
    loadSidebarData();
  }, [loadSidebarData]);

  // Open a specific conversation thread
  const openConversation = useCallback(async (convId) => {
    if (!convId) return;
    setActiveConvId(convId);
    setLoadingThread(true);
    setErrorMsg('');
    try {
      const token = localStorage.getItem('learnspace_token');
      const res = await fetch(`/api/messages/conversations/${convId}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        setActiveConvMeta(data.conversation);
        setMessages(data.messages || []);
        setSharedCourses(data.sharedCourses || []);
        setConversations((prev) =>
          prev.map((c) => (Number(c.id) === Number(convId) ? { ...c, unread_count: 0 } : c))
        );
        refreshUnreadCount();
      }
    } catch (err) {
      console.error('Error loading thread:', err);
    } finally {
      setLoadingThread(false);
    }
  }, [refreshUnreadCount]);

  // Start or resume conversation with a contact
  const startConversationWithContact = useCallback(
    async (peerId, courseId = null) => {
      try {
        const token = localStorage.getItem('learnspace_token');
        const res = await fetch('/api/messages/conversations', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify({ peerId, courseId })
        });
        const conv = await res.json();
        if (res.ok && conv?.id) {
          setComposeModalOpen(false);
          setConversations((prev) => {
            const exists = prev.some((c) => Number(c.id) === Number(conv.id));
            return exists ? prev : [conv, ...prev];
          });
          await openConversation(conv.id);
        } else {
          setErrorMsg(conv.error || 'Could not start conversation.');
        }
      } catch (err) {
        console.error(err);
        setErrorMsg('Network error starting conversation.');
      }
    },
    [openConversation]
  );

  // Honor initialPeerId shortcut (e.g. from Teacher Roster "Message Student" or Course Instructor link)
  useEffect(() => {
    if (initialPeerId && !loadingList) {
      startConversationWithContact(initialPeerId);
      onConsumeInitialPeer?.();
    }
  }, [initialPeerId, loadingList, startConversationWithContact, onConsumeInitialPeer]);

  // Auto-select first conversation on desktop if none selected
  useEffect(() => {
    if (!loadingList && !activeConvId && !initialPeerId && conversations.length > 0 && window.innerWidth >= 768) {
      openConversation(conversations[0].id);
    }
  }, [loadingList, activeConvId, initialPeerId, conversations, openConversation]);

  // Auto-scroll to newest message
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, typingMap[activeConvId]]);

  // Subscribe to real-time SSE events (message:new, typing, message:read, resync)
  useEffect(() => {
    const typingTimeouts = new Map();

    const unsubscribe = subscribeMessageEvent((type, payload) => {
      if (type === 'message:new' && payload?.conversation_id) {
        const convId = Number(payload.conversation_id);
        const isCurrent = Number(activeConvIdRef.current) === convId;
        const isMine = Number(payload.sender_id) === Number(currentUser?.id);

        // Append to active message stream (deduplicated by message id)
        if (isCurrent) {
          setMessages((prev) => {
            if (prev.some((m) => Number(m.id) === Number(payload.id))) return prev;
            return [...prev, payload];
          });
          // Clear peer's typing dot immediately when their message arrives
          if (!isMine) {
            setTypingMap((prev) => ({ ...prev, [convId]: false }));
            // Mark read in real time since this chat is currently open!
            const token = localStorage.getItem('learnspace_token');
            fetch(`/api/messages/conversations/${convId}/read`, {
              method: 'PATCH',
              headers: { Authorization: `Bearer ${token}` }
            }).catch(() => {});
          }
        }

        // Update & bubble conversation to top of left sidebar
        setConversations((prev) => {
          const idx = prev.findIndex((c) => Number(c.id) === convId);
          if (idx === -1) {
            loadSidebarData();
            return prev;
          }
          const updated = {
            ...prev[idx],
            last_message_body: payload.body || (payload.attachment_name ? `📎 ${payload.attachment_name}` : ''),
            last_message_at: payload.created_at || new Date().toISOString(),
            last_sender_id: payload.sender_id,
            unread_count: isCurrent || isMine ? 0 : (Number(prev[idx].unread_count) || 0) + 1
          };
          return [updated, ...prev.filter((_, i) => i !== idx)];
        });
      } else if (type === 'typing' && payload?.conversationId) {
        const convId = Number(payload.conversationId);
        if (Number(payload.userId) === Number(currentUser?.id)) return;
        setTypingMap((prev) => ({ ...prev, [convId]: Boolean(payload.isTyping) }));

        if (typingTimeouts.has(convId)) clearTimeout(typingTimeouts.get(convId));
        if (payload.isTyping) {
          const t = setTimeout(() => {
            setTypingMap((prev) => ({ ...prev, [convId]: false }));
          }, 4500);
          typingTimeouts.set(convId, t);
        }
      } else if (type === 'message:read' && payload?.conversationId) {
        const convId = Number(payload.conversationId);
        if (Number(activeConvIdRef.current) === convId) {
          const readTime = payload.readAt || new Date().toISOString();
          setMessages((prev) =>
            prev.map((m) =>
              Number(m.sender_id) === Number(currentUser?.id) && !m.read_at
                ? { ...m, read_at: readTime }
                : m
            )
          );
        }
      } else if (type === 'resync') {
        loadSidebarData();
        if (activeConvIdRef.current) openConversation(activeConvIdRef.current);
      }
    });

    return () => {
      unsubscribe();
      for (const t of typingTimeouts.values()) clearTimeout(t);
    };
  }, [subscribeMessageEvent, currentUser?.id, loadSidebarData, openConversation]);

  // Emit throttled typing events while composing
  const sendTypingSignal = useCallback((convId, isTyping) => {
    if (!convId) return;
    const token = localStorage.getItem('learnspace_token');
    fetch(`/api/messages/conversations/${convId}/typing`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({ isTyping })
    }).catch(() => {});
  }, []);

  const handleDraftChange = (val) => {
    setDraftText(val);
    if (!activeConvId) return;
    const now = Date.now();
    if (val.trim() && now - lastTypingSentRef.current > 2000) {
      lastTypingSentRef.current = now;
      sendTypingSignal(activeConvId, true);
    }
    if (typingStopTimerRef.current) clearTimeout(typingStopTimerRef.current);
    typingStopTimerRef.current = setTimeout(() => {
      sendTypingSignal(activeConvId, false);
      lastTypingSentRef.current = 0;
    }, 2200);
  };

  const handleSendMessage = async (e, overrideText = null) => {
    if (e) e.preventDefault();
    if (!activeConvId || sending) return;
    const textToSend = overrideText !== null ? overrideText : draftText.trim();
    if (!textToSend && !attachmentFile) return;

    setSending(true);
    setErrorMsg('');
    setShowEmojiPicker(false);
    if (typingStopTimerRef.current) clearTimeout(typingStopTimerRef.current);
    sendTypingSignal(activeConvId, false);
    lastTypingSentRef.current = 0;

    try {
      const token = localStorage.getItem('learnspace_token');
      let res;
      if (attachmentFile) {
        const fd = new FormData();
        if (textToSend) fd.append('body', textToSend);
        fd.append('attachment', attachmentFile);
        res = await fetch(`/api/messages/conversations/${activeConvId}`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: fd
        });
      } else {
        res = await fetch(`/api/messages/conversations/${activeConvId}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify({ body: textToSend })
        });
      }

      const saved = await res.json();
      if (res.ok) {
        if (overrideText === null) setDraftText('');
        setAttachmentFile(null);
        if (fileInputRef.current) fileInputRef.current.value = '';
        // Immediately reflect sent message (SSE listener deduplicates by id)
        setMessages((prev) => (prev.some((m) => Number(m.id) === Number(saved.id)) ? prev : [...prev, saved]));
      } else {
        setErrorMsg(saved.error || 'Could not send message.');
      }
    } catch (err) {
      console.error('Send error:', err);
      setErrorMsg('Network error while sending message.');
    } finally {
      setSending(false);
    }
  };

  const filteredConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter(
      (c) =>
        c.peer?.name?.toLowerCase().includes(q) ||
        c.last_message_body?.toLowerCase().includes(q) ||
        c.course_title?.toLowerCase().includes(q)
    );
  }, [conversations, searchQuery]);

  const filteredContacts = useMemo(() => {
    const q = contactSearch.trim().toLowerCase();
    if (!q) return contacts;
    return contacts.filter(
      (c) =>
        c.name?.toLowerCase().includes(q) ||
        c.email?.toLowerCase().includes(q) ||
        c.shared_courses?.toLowerCase().includes(q)
    );
  }, [contacts, contactSearch]);

  // Last outgoing message that was seen by the peer (for authentic Messenger mini avatar receipt!)
  const lastSeenOwnMsgId = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (Number(messages[i].sender_id) === Number(currentUser?.id) && messages[i].read_at) {
        return messages[i].id;
      }
    }
    return null;
  }, [messages, currentUser?.id]);

  const sharedAttachments = useMemo(
    () => messages.filter((m) => Boolean(m.attachment_url)),
    [messages]
  );

  const activePeer = activeConvMeta?.peer || conversations.find((c) => Number(c.id) === Number(activeConvId))?.peer;
  const activePeerOnline = activePeer ? isOnline(activePeer.id, activePeer.online) : false;
  const isPeerTyping = Boolean(activeConvId && typingMap[activeConvId]);

  const roleLabel = currentUser?.role === 'student' ? 'Instructors' : 'Students';

  return (
    <div className="bg-white rounded-3xl border border-slate-200/90 shadow-sm overflow-hidden flex h-[calc(100vh-148px)] min-h-[540px]">
      {/* =====================================================================
          1. LEFT MESSENGER CONVERSATIONS SIDEBAR
      ===================================================================== */}
      <aside
        className={`w-full md:w-80 lg:w-[330px] border-r border-slate-200 flex flex-col shrink-0 bg-white ${
          activeConvId ? 'hidden md:flex' : 'flex'
        }`}
      >
        {/* Top Messenger Header */}
        <div className="px-4 pt-4 pb-3 space-y-3 shrink-0">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <h1 className="font-heading font-extrabold text-xl text-slate-900 tracking-tight">
                Chats
              </h1>
              <span
                className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full ${
                  connected
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/80'
                    : 'bg-slate-100 text-slate-500'
                }`}
                title={connected ? 'Real-time SSE connected' : 'Connecting...'}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${connected ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'}`} />
                {connected ? 'Live' : 'Sync'}
              </span>
            </div>

            <button
              type="button"
              onClick={() => setComposeModalOpen(true)}
              className="w-9 h-9 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-800 flex items-center justify-center transition-colors cursor-pointer"
              title={`New message to ${roleLabel.toLowerCase()}`}
              aria-label="New message"
            >
              <SquarePen className="w-4 h-4" />
            </button>
          </div>

          {/* Search Messenger Pill */}
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search Messenger..."
              className="w-full pl-9 pr-4 py-2 text-xs bg-[#F0F2F5] rounded-full text-slate-800 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#0084FF]/30"
            />
          </div>

          {/* Active Now / Quick Contacts Strip */}
          {contacts.length > 0 && (
            <div className="flex items-center gap-3 overflow-x-auto pb-1 pt-0.5 no-scrollbar">
              {contacts.slice(0, 8).map((c) => {
                const online = isOnline(c.id, c.online);
                const firstName = String(c.name || '').split(' ')[0];
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => startConversationWithContact(c.id, c.primary_course_id)}
                    className="flex flex-col items-center gap-1 shrink-0 group cursor-pointer w-13"
                    title={`Message ${c.name}${c.shared_courses ? ` (${c.shared_courses})` : ''}`}
                  >
                    <div className="relative">
                      <img
                        src={c.avatar_url || DEFAULT_AVATAR}
                        alt={c.name}
                        className="w-11 h-11 rounded-full object-cover ring-2 ring-slate-100 group-hover:ring-[#0084FF] transition-all"
                      />
                      {online && (
                        <span className="absolute bottom-0 right-0 w-3.5 h-3.5 rounded-full bg-emerald-500 border-2 border-white" />
                      )}
                    </div>
                    <span className="text-[10px] font-medium text-slate-600 truncate w-full text-center group-hover:text-[#0084FF]">
                      {firstName}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Conversations List */}
        <div className="flex-1 overflow-y-auto px-2 pb-3 space-y-0.5">
          {loadingList ? (
            <div className="p-10 text-center text-xs text-slate-400">
              <Loader2 className="w-5 h-5 animate-spin text-[#0084FF] mx-auto mb-2" />
              Loading conversations...
            </div>
          ) : filteredConversations.length === 0 ? (
            <div className="p-8 text-center space-y-3">
              <div className="w-12 h-12 rounded-full bg-blue-50 text-[#0084FF] flex items-center justify-center mx-auto">
                <MessageCircle className="w-6 h-6" />
              </div>
              <div>
                <p className="text-xs font-bold text-slate-800">No messages yet</p>
                <p className="text-[11px] text-slate-500 mt-1">
                  Start a real-time chat with your {roleLabel.toLowerCase()}.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setComposeModalOpen(true)}
                className="px-4 py-2 rounded-full bg-[#0084FF] hover:bg-blue-600 text-white text-xs font-semibold cursor-pointer"
              >
                Start a Chat
              </button>
            </div>
          ) : (
            filteredConversations.map((conv) => {
              const active = Number(conv.id) === Number(activeConvId);
              const peerOnline = isOnline(conv.peer?.id, conv.peer?.online);
              const hasUnread = Number(conv.unread_count) > 0;
              const isTypingHere = Boolean(typingMap[conv.id]);
              const lastIsMine = Number(conv.last_sender_id) === Number(currentUser?.id);

              return (
                <button
                  key={conv.id}
                  type="button"
                  onClick={() => openConversation(conv.id)}
                  className={`w-full flex items-center gap-3 p-2.5 rounded-2xl text-left transition-colors cursor-pointer ${
                    active ? 'bg-blue-50/90' : 'hover:bg-slate-100/80'
                  }`}
                >
                  <div className="relative shrink-0">
                    <img
                      src={conv.peer?.avatar_url || DEFAULT_AVATAR}
                      alt={conv.peer?.name}
                      className="w-12 h-12 rounded-full object-cover"
                    />
                    {peerOnline && (
                      <span className="absolute bottom-0 right-0 w-3.5 h-3.5 rounded-full bg-emerald-500 border-2 border-white" />
                    )}
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`text-[13px] truncate ${
                          hasUnread ? 'font-extrabold text-slate-950' : 'font-semibold text-slate-800'
                        }`}
                      >
                        {conv.peer?.name}
                      </span>
                      <span className="text-[10px] text-slate-400 shrink-0">
                        {formatRelativeTime(conv.last_message_at)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 mt-0.5">
                      {isTypingHere ? (
                        <span className="text-[11px] font-semibold text-[#0084FF] animate-pulse truncate">
                          Typing...
                        </span>
                      ) : (
                        <p
                          className={`text-xs truncate ${
                            hasUnread ? 'font-bold text-slate-900' : 'text-slate-500'
                          }`}
                        >
                          {conv.last_message_body
                            ? `${lastIsMine ? 'You: ' : ''}${conv.last_message_body}`
                            : 'Say hello 👋'}
                        </p>
                      )}

                      {hasUnread && (
                        <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[#0084FF] text-white text-[10px] font-bold flex items-center justify-center shrink-0">
                          {conv.unread_count}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* =====================================================================
          2. CENTER FACEBOOK MESSENGER CHAT STAGE
      ===================================================================== */}
      <section
        className={`flex-1 flex flex-col min-w-0 bg-white ${
          !activeConvId ? 'hidden md:flex' : 'flex'
        }`}
      >
        {!activeConvId ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-4">
            <div className="w-16 h-16 rounded-full bg-gradient-to-tr from-[#0084FF] to-indigo-500 text-white flex items-center justify-center shadow-lg">
              <MessageCircle className="w-8 h-8" />
            </div>
            <div className="max-w-sm">
              <h2 className="font-heading font-bold text-lg text-slate-900">
                LearnSpace Messenger
              </h2>
              <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
                Select a conversation on the left or start a real-time chat with your {roleLabel.toLowerCase()} for office hours, project questions, and feedback.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setComposeModalOpen(true)}
              className="px-5 py-2.5 rounded-full bg-[#0084FF] hover:bg-blue-600 text-white text-xs font-semibold shadow-sm cursor-pointer"
            >
              Message {currentUser?.role === 'student' ? 'an Instructor' : 'a Student'}
            </button>
          </div>
        ) : (
          <>
            {/* Messenger Chat Header */}
            <header className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => setActiveConvId(null)}
                  className="md:hidden p-1.5 -ml-1 text-slate-600 hover:bg-slate-100 rounded-full cursor-pointer"
                  aria-label="Back to chats"
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>

                <div className="relative shrink-0">
                  <img
                    src={activePeer?.avatar_url || DEFAULT_AVATAR}
                    alt={activePeer?.name}
                    className="w-10 h-10 rounded-full object-cover"
                  />
                  {activePeerOnline && (
                    <span className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-emerald-500 border-2 border-white" />
                  )}
                </div>

                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h2 className="font-heading font-bold text-sm text-slate-900 truncate">
                      {activePeer?.name || 'Conversation'}
                    </h2>
                    <span className="hidden sm:inline-block text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-blue-50 text-[#0084FF] shrink-0">
                      {activePeer?.role === 'teacher' ? 'Instructor' : 'Student'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 truncate">
                    {isPeerTyping ? (
                      <span className="text-[#0084FF] font-semibold">Typing...</span>
                    ) : activePeerOnline ? (
                      <span className="text-emerald-600 font-semibold">Active now</span>
                    ) : (
                      activePeer?.headline || 'LearnSpace Member'
                    )}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {activeConvMeta?.course_code && (
                  <span className="hidden lg:inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 text-[11px] font-semibold">
                    <BookOpen className="w-3 h-3 text-[#0084FF]" />
                    {activeConvMeta.course_code}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setShowInfoPanel((v) => !v)}
                  className={`p-2 rounded-full transition-colors cursor-pointer ${
                    showInfoPanel
                      ? 'bg-blue-50 text-[#0084FF]'
                      : 'text-slate-500 hover:bg-slate-100 hover:text-[#0084FF]'
                  }`}
                  title="Conversation info"
                  aria-label="Toggle conversation info"
                >
                  <Info className="w-5 h-5" />
                </button>
              </div>
            </header>

            {/* Message Feed */}
            <div className="flex-1 overflow-y-auto px-4 py-4 space-y-1 bg-white">
              {loadingThread ? (
                <div className="h-full flex items-center justify-center text-xs text-slate-400">
                  <Loader2 className="w-5 h-5 animate-spin text-[#0084FF] mr-2" />
                  Loading messages...
                </div>
              ) : (
                <>
                  {/* Messenger Profile Intro at Top of Thread */}
                  <div className="py-6 text-center space-y-2 border-b border-slate-100 mb-4">
                    <img
                      src={activePeer?.avatar_url || DEFAULT_AVATAR}
                      alt=""
                      className="w-16 h-16 rounded-full object-cover mx-auto ring-4 ring-slate-100"
                    />
                    <div>
                      <h3 className="font-heading font-bold text-base text-slate-900">
                        {activePeer?.name}
                      </h3>
                      <p className="text-xs text-slate-500">{activePeer?.headline}</p>
                      {sharedCourses.length > 0 && (
                        <p className="text-[11px] text-blue-600 font-medium mt-1">
                          Shared course: {sharedCourses.map((c) => c.title).join(', ')}
                        </p>
                      )}
                    </div>
                  </div>

                  {messages.length === 0 && (
                    <div className="text-center py-6 text-xs text-slate-400">
                      Start the conversation — messages arrive instantaneously in real time!
                    </div>
                  )}

                  {messages.map((msg, idx) => {
                    const isMine = Number(msg.sender_id) === Number(currentUser?.id);
                    const prev = messages[idx - 1];
                    const next = messages[idx + 1];
                    const samePrev = prev && Number(prev.sender_id) === Number(msg.sender_id);
                    const sameNext = next && Number(next.sender_id) === Number(msg.sender_id);

                    const showDateHeader =
                      !prev ||
                      new Date(prev.created_at).toDateString() !== new Date(msg.created_at).toDateString();

                    const isImgAttachment = msg.attachment_url && isImageMimeOrName(msg.attachment_mime, msg.attachment_name);
                    const isLastOwnMessage = isMine && idx === messages.length - 1;

                    return (
                      <React.Fragment key={msg.id}>
                        {showDateHeader && (
                          <div className="py-3 text-center">
                            <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 bg-slate-50 px-3 py-1 rounded-full">
                              {formatDateDivider(msg.created_at)}
                            </span>
                          </div>
                        )}

                        <div
                          className={`flex items-end gap-2 ${isMine ? 'justify-end' : 'justify-start'} ${
                            samePrev ? 'mt-0.5' : 'mt-2.5'
                          }`}
                        >
                          {!isMine && (
                            <div className="w-7 shrink-0">
                              {!sameNext && (
                                <img
                                  src={msg.sender_avatar || activePeer?.avatar_url || DEFAULT_AVATAR}
                                  alt=""
                                  className="w-7 h-7 rounded-full object-cover"
                                />
                              )}
                            </div>
                          )}

                          <div
                            className={`max-w-[75%] sm:max-w-[66%] flex flex-col ${
                              isMine ? 'items-end' : 'items-start'
                            }`}
                          >
                            {/* Attachment Render */}
                            {msg.attachment_url && (
                              isImgAttachment ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPreviewFile({
                                      title: msg.attachment_name || 'Image Attachment',
                                      previewUrl: msg.attachment_url,
                                      downloadUrl: `${msg.attachment_url}?download=1`,
                                      fileType: 'image'
                                    })
                                  }
                                  className="mb-1 rounded-2xl overflow-hidden border border-slate-200 hover:opacity-95 transition-opacity cursor-pointer"
                                >
                                  <img
                                    src={withAuthToken(msg.attachment_url)}
                                    alt={msg.attachment_name || 'Shared image'}
                                    className="max-h-60 max-w-full object-cover"
                                  />
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPreviewFile({
                                      title: msg.attachment_name || 'Attachment',
                                      previewUrl: msg.attachment_url,
                                      downloadUrl: `${msg.attachment_url}?download=1`,
                                      fileType: inferExtType(msg.attachment_name, msg.attachment_mime)
                                    })
                                  }
                                  className={`mb-1 flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl border text-xs font-semibold cursor-pointer transition-colors ${
                                    isMine
                                      ? 'bg-blue-700 border-blue-500 text-white hover:bg-blue-800'
                                      : 'bg-slate-100 border-slate-200 text-slate-800 hover:bg-slate-200'
                                  }`}
                                >
                                  <FileText className="w-4 h-4 shrink-0" />
                                  <span className="truncate max-w-[200px]">{msg.attachment_name}</span>
                                  <Eye className="w-3.5 h-3.5 opacity-80 shrink-0" />
                                </button>
                              )
                            )}

                            {/* Text Bubble */}
                            {msg.body && (
                              <div
                                title={formatMessageTime(msg.created_at)}
                                className={`px-3.5 py-2 text-[13.5px] leading-snug break-words whitespace-pre-wrap ${
                                  isMine
                                    ? 'bg-[#0084FF] text-white'
                                    : 'bg-[#F0F2F5] text-slate-900'
                                } ${
                                  isMine
                                    ? `${samePrev ? 'rounded-tr-md' : 'rounded-tr-[20px]'} ${sameNext ? 'rounded-br-md' : 'rounded-br-[20px]'} rounded-l-[20px]`
                                    : `${samePrev ? 'rounded-tl-md' : 'rounded-tl-[20px]'} ${sameNext ? 'rounded-bl-md' : 'rounded-bl-[20px]'} rounded-r-[20px]`
                                }`}
                              >
                                {msg.body}
                              </div>
                            )}

                            {/* Timestamp on end of group */}
                            {!sameNext && (
                              <span className="text-[10px] text-slate-400 mt-1 px-1 flex items-center gap-1">
                                <span>{formatMessageTime(msg.created_at)}</span>
                                {isLastOwnMessage && !msg.read_at && (
                                  <span className="inline-flex items-center gap-0.5 text-slate-400">
                                    • <Check className="w-3 h-3" /> Sent
                                  </span>
                                )}
                              </span>
                            )}

                            {/* Messenger "Seen" Mini Avatar Receipt */}
                            {isMine && Number(msg.id) === Number(lastSeenOwnMsgId) && (
                              <div
                                className="flex items-center gap-1 mt-1"
                                title={`Seen by ${activePeer?.name} at ${formatMessageTime(msg.read_at)}`}
                              >
                                <span className="text-[10px] text-slate-400 font-medium">Seen</span>
                                <img
                                  src={activePeer?.avatar_url || DEFAULT_AVATAR}
                                  alt="Seen"
                                  className="w-4 h-4 rounded-full object-cover ring-1 ring-slate-200"
                                />
                              </div>
                            )}
                          </div>
                        </div>
                      </React.Fragment>
                    );
                  })}

                  {/* Live Animated 3-Dot Typing Bubble */}
                  {isPeerTyping && (
                    <div className="flex items-end gap-2 mt-2.5">
                      <img
                        src={activePeer?.avatar_url || DEFAULT_AVATAR}
                        alt=""
                        className="w-7 h-7 rounded-full object-cover"
                      />
                      <div className="bg-[#F0F2F5] rounded-[20px] px-4 py-3 flex items-center gap-1">
                        <span className="w-2 h-2 rounded-full bg-slate-400 animate-bounce [animation-delay:-0.25s]" />
                        <span className="w-2 h-2 rounded-full bg-slate-400 animate-bounce [animation-delay:-0.12s]" />
                        <span className="w-2 h-2 rounded-full bg-slate-400 animate-bounce" />
                      </div>
                    </div>
                  )}

                  <div ref={messagesEndRef} />
                </>
              )}
            </div>

            {/* Error Banner */}
            {errorMsg && (
              <div className="mx-4 mb-2 px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center justify-between">
                <span>{errorMsg}</span>
                <button type="button" onClick={() => setErrorMsg('')} className="cursor-pointer">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Selected Attachment Preview Chip */}
            {attachmentFile && (
              <div className="mx-4 mb-2 px-3 py-2 rounded-2xl bg-blue-50 border border-blue-200 flex items-center justify-between gap-2 text-xs text-blue-900">
                <div className="flex items-center gap-2 min-w-0">
                  {attachmentFile.type.startsWith('image/') ? (
                    <ImageIcon className="w-4 h-4 text-[#0084FF] shrink-0" />
                  ) : (
                    <FileText className="w-4 h-4 text-[#0084FF] shrink-0" />
                  )}
                  <span className="font-semibold truncate">{attachmentFile.name}</span>
                  <span className="text-[10px] text-blue-600 shrink-0">
                    ({Math.max(1, Math.round(attachmentFile.size / 1024))} KB)
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setAttachmentFile(null);
                    if (fileInputRef.current) fileInputRef.current.value = '';
                  }}
                  className="p-1 rounded-full hover:bg-blue-100 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Messenger Bottom Composer */}
            <form
              onSubmit={handleSendMessage}
              className="px-3 sm:px-4 py-3 border-t border-slate-200 bg-white flex items-center gap-2 shrink-0 relative"
            >
              <input
                ref={fileInputRef}
                type="file"
                className="hidden"
                accept=".pdf,.pptx,.docx,.txt,.md,.csv,.zip,.png,.jpg,.jpeg,.webp,.gif"
                onChange={(e) => setAttachmentFile(e.target.files?.[0] || null)}
              />

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="p-2 rounded-full text-[#0084FF] hover:bg-blue-50 transition-colors cursor-pointer shrink-0"
                title="Attach file or image"
                aria-label="Attach file or image"
              >
                <Paperclip className="w-5 h-5" />
              </button>

              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShowEmojiPicker((v) => !v)}
                  className="p-2 rounded-full text-[#0084FF] hover:bg-blue-50 transition-colors cursor-pointer shrink-0"
                  title="Insert emoji"
                  aria-label="Insert emoji"
                >
                  <Smile className="w-5 h-5" />
                </button>

                {showEmojiPicker && (
                  <div className="absolute bottom-12 left-0 bg-white border border-slate-200 rounded-2xl shadow-xl p-2 grid grid-cols-6 gap-1 z-30 w-52">
                    {QUICK_EMOJIS.map((em) => (
                      <button
                        key={em}
                        type="button"
                        onClick={() => {
                          handleDraftChange(`${draftText}${em}`);
                          setShowEmojiPicker(false);
                        }}
                        className="text-lg p-1.5 hover:bg-slate-100 rounded-xl cursor-pointer transition-colors"
                      >
                        {em}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <input
                type="text"
                value={draftText}
                onChange={(e) => handleDraftChange(e.target.value)}
                placeholder="Aa"
                className="flex-1 px-4 py-2.5 text-sm bg-[#F0F2F5] rounded-full text-slate-900 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#0084FF]/30"
              />

              {draftText.trim() || attachmentFile ? (
                <button
                  type="submit"
                  disabled={sending}
                  className="p-2.5 rounded-full bg-[#0084FF] hover:bg-blue-600 disabled:opacity-50 text-white transition-colors cursor-pointer shrink-0 shadow-xs"
                  aria-label="Send message"
                >
                  <Send className="w-4 h-4" />
                </button>
              ) : (
                <button
                  type="button"
                  disabled={sending}
                  onClick={() => handleSendMessage(null, '👍')}
                  className="p-2.5 rounded-full text-[#0084FF] hover:bg-blue-50 transition-colors cursor-pointer shrink-0"
                  title="Send a quick thumbs up"
                  aria-label="Send thumbs up"
                >
                  <ThumbsUp className="w-5 h-5" />
                </button>
              )}
            </form>
          </>
        )}
      </section>

      {/* =====================================================================
          3. RIGHT COLLAPSIBLE CHAT DETAILS DRAWER
      ===================================================================== */}
      {activeConvId && showInfoPanel && activePeer && (
        <aside className="hidden xl:flex w-72 border-l border-slate-200 bg-white flex-col overflow-y-auto p-5 space-y-6 shrink-0">
          <div className="text-center space-y-2.5 pt-2">
            <div className="relative inline-block">
              <img
                src={activePeer.avatar_url || DEFAULT_AVATAR}
                alt={activePeer.name}
                className="w-20 h-20 rounded-full object-cover ring-4 ring-slate-100"
              />
              {activePeerOnline && (
                <span className="absolute bottom-1 right-1 w-4 h-4 rounded-full bg-emerald-500 border-2 border-white" />
              )}
            </div>
            <div>
              <h3 className="font-heading font-bold text-base text-slate-900">
                {activePeer.name}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">{activePeer.headline}</p>
              <p className="text-[11px] font-mono text-slate-400 mt-0.5 truncate">
                {activePeer.email}
              </p>
              <span
                className={`inline-flex items-center gap-1 mt-2 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                  activePeerOnline
                    ? 'bg-emerald-50 text-emerald-700'
                    : 'bg-slate-100 text-slate-500'
                }`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${activePeerOnline ? 'bg-emerald-500' : 'bg-slate-400'}`} />
                {activePeerOnline ? 'Active now' : 'Offline'}
              </span>
            </div>
          </div>

          {/* Shared Courses */}
          <div className="space-y-2.5 border-t border-slate-100 pt-4">
            <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Shared Courses
            </h4>
            {sharedCourses.length === 0 ? (
              <p className="text-xs text-slate-400">Direct institutional conversation</p>
            ) : (
              <div className="space-y-2">
                {sharedCourses.map((c) => (
                  <div
                    key={c.id}
                    className="p-2.5 rounded-xl bg-slate-50 border border-slate-100 flex items-center gap-2.5 text-xs"
                  >
                    <BookOpen className="w-4 h-4 text-[#0084FF] shrink-0" />
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-800 truncate">{c.title}</p>
                      <p className="text-[10px] font-mono text-slate-400">{c.course_code}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Shared Media & Files */}
          <div className="space-y-2.5 border-t border-slate-100 pt-4">
            <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Shared Files &amp; Media ({sharedAttachments.length})
            </h4>
            {sharedAttachments.length === 0 ? (
              <p className="text-xs text-slate-400">No files shared in this chat yet.</p>
            ) : (
              <div className="space-y-2">
                {sharedAttachments.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() =>
                      setPreviewFile({
                        title: m.attachment_name,
                        previewUrl: m.attachment_url,
                        downloadUrl: `${m.attachment_url}?download=1`,
                        fileType: inferExtType(m.attachment_name, m.attachment_mime)
                      })
                    }
                    className="w-full p-2 rounded-xl bg-slate-50 hover:bg-blue-50 border border-slate-100 flex items-center gap-2.5 text-left text-xs transition-colors cursor-pointer"
                  >
                    {isImageMimeOrName(m.attachment_mime, m.attachment_name) ? (
                      <ImageIcon className="w-4 h-4 text-[#0084FF] shrink-0" />
                    ) : (
                      <FileText className="w-4 h-4 text-rose-500 shrink-0" />
                    )}
                    <span className="truncate flex-1 font-medium text-slate-700">
                      {m.attachment_name}
                    </span>
                    <Download className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  </button>
                ))}
              </div>
            )}
          </div>
        </aside>
      )}

      {/* =====================================================================
          NEW MESSAGE / CONTACT PICKER MODAL
      ===================================================================== */}
      {composeModalOpen && (
        <div
          className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 z-50"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-3xl w-full max-w-md shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <h3 className="font-heading font-bold text-base text-slate-900">
                New Message
              </h3>
              <button
                type="button"
                onClick={() => setComposeModalOpen(false)}
                className="p-1.5 rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 border-b border-slate-100">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  autoFocus
                  value={contactSearch}
                  onChange={(e) => setContactSearch(e.target.value)}
                  placeholder={`Search ${roleLabel.toLowerCase()} by name or course...`}
                  className="w-full pl-9 pr-4 py-2 text-xs bg-[#F0F2F5] rounded-full focus:outline-none focus:ring-2 focus:ring-[#0084FF]/30"
                />
              </div>
            </div>

            <div className="max-h-80 overflow-y-auto p-2 space-y-1">
              {filteredContacts.length === 0 ? (
                <p className="text-center py-8 text-xs text-slate-400">
                  No matching {roleLabel.toLowerCase()} found.
                </p>
              ) : (
                filteredContacts.map((c) => {
                  const online = isOnline(c.id, c.online);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => startConversationWithContact(c.id, c.primary_course_id)}
                      className="w-full flex items-center gap-3 p-2.5 rounded-2xl hover:bg-slate-100 text-left transition-colors cursor-pointer"
                    >
                      <div className="relative shrink-0">
                        <img
                          src={c.avatar_url || DEFAULT_AVATAR}
                          alt={c.name}
                          className="w-11 h-11 rounded-full object-cover"
                        />
                        {online && (
                          <span className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-emerald-500 border-2 border-white" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-bold text-slate-900 truncate">{c.name}</p>
                        <p className="text-[11px] text-slate-500 truncate">
                          {c.shared_courses || c.headline || c.email}
                        </p>
                      </div>
                      <span className="text-[10px] font-bold text-[#0084FF] bg-blue-50 px-2.5 py-1 rounded-full shrink-0">
                        Chat
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* Attachment Inline Preview Modal */}
      <PdfPreviewModal
        isOpen={Boolean(previewFile)}
        onClose={() => setPreviewFile(null)}
        title={previewFile?.title}
        previewUrl={previewFile?.previewUrl}
        downloadUrl={previewFile?.downloadUrl}
        fileType={previewFile?.fileType}
        allowDownload={true}
      />
    </div>
  );
}
