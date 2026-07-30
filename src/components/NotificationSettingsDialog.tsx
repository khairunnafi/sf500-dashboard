import React, { useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Switch } from '@/components/ui/switch';
import { Button } from '@/components/ui/button';
import { Mail, Smartphone, MessageCircle, Send } from 'lucide-react';
import {
  getCurrentUserProfile,
  supabase,
  updateUserProfile,
  UserProfile,
  createTelegramLinkToken,
  unlinkTelegram,
} from '@/lib/supabase';
import { TELEGRAM_BOT_USERNAME } from '@/lib/telegram-config';
import { useToast } from '@/hooks/use-toast';

interface NotificationSettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  profile: UserProfile;
  onProfileUpdate: (updates: Partial<UserProfile>) => void;
}

const NotificationSettingsDialog: React.FC<NotificationSettingsDialogProps> = ({
  open,
  onOpenChange,
  profile,
  onProfileUpdate,
}) => {
  const [isSaving, setIsSaving] = useState(false);
  const [linkingTelegram, setLinkingTelegram] = useState(false);
  const [unlinkingTelegram, setUnlinkingTelegram] = useState(false);
  const { toast } = useToast();

  const emailEnabled = profile.email_alerts_enabled ?? true;
  const isTelegramLinked = !!profile.telegram_chat_id;

  const handleEmailToggle = async (checked: boolean) => {
    setIsSaving(true);
    // Optimistic update — revert if the save fails.
    onProfileUpdate({ email_alerts_enabled: checked });

    const { data: { user } } = await supabase.auth.getUser();
    const userId = user?.id ?? profile.id;
    const success = await updateUserProfile(userId, { email_alerts_enabled: checked });

    if (!success) {
      onProfileUpdate({ email_alerts_enabled: !checked });
      toast({
        title: 'Update Failed',
        description: 'Could not update your email alert preference. Please try again.',
        variant: 'destructive',
      });
    }
    setIsSaving(false);
  };

  const handleLinkTelegram = async () => {
    setLinkingTelegram(true);
    try {
      const token = await createTelegramLinkToken(profile.id);
      if (!token) {
        toast({ title: 'Error', description: 'Could not start Telegram linking. Please try again.', variant: 'destructive' });
        return;
      }
      window.open(`https://t.me/${TELEGRAM_BOT_USERNAME}?start=${token}`, '_blank');

      // Linking happens server-side once the user taps Start in Telegram —
      // refresh from the DB when they come back to this tab so the row
      // reflects it as soon as it actually completes.
      const onFocus = async () => {
        window.removeEventListener('focus', onFocus);
        const fresh = await getCurrentUserProfile();
        if (fresh) onProfileUpdate({ telegram_chat_id: fresh.telegram_chat_id });
      };
      window.addEventListener('focus', onFocus);
    } finally {
      setLinkingTelegram(false);
    }
  };

  const handleUnlinkTelegram = async () => {
    setUnlinkingTelegram(true);
    const success = await unlinkTelegram();
    setUnlinkingTelegram(false);
    if (success) {
      onProfileUpdate({ telegram_chat_id: null });
      toast({ title: 'Telegram Unlinked', description: 'You will no longer receive alerts on Telegram.' });
    } else {
      toast({ title: 'Error', description: 'Could not unlink Telegram. Please try again.', variant: 'destructive' });
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm rounded-2xl p-6">
        <DialogHeader className="mb-1">
          <DialogTitle className="text-lg font-semibold text-foreground font-sans">
            Notification Settings
          </DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground font-sans">
            Choose how you're alerted when a device raises an alarm.
          </DialogDescription>
        </DialogHeader>

        <div className="divide-y divide-slate-200">
          {/* EMAIL — the only live channel */}
          <div className="flex items-center gap-3 py-3.5 first:pt-0">
            <div className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
              <Mail className="h-4 w-4" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-slate-900 font-sans">Email</p>
              <p className="text-xs text-slate-500 truncate font-sans">{profile.email}</p>
            </div>
            <Switch checked={emailEnabled} onCheckedChange={handleEmailToggle} disabled={isSaving} />
          </div>

          {/* SMS / WhatsApp — greyed out until phone number + backend exist */}
          <div className="flex items-center gap-3 py-3.5 opacity-45 pointer-events-none">
            <div className="w-8 h-8 rounded-lg bg-slate-100 text-slate-400 flex items-center justify-center shrink-0">
              <Smartphone className="h-4 w-4" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-slate-900 font-sans">SMS</p>
              <p className="text-xs text-slate-500 truncate font-sans">
                {profile.phone_number || 'Not set'}
              </p>
            </div>
            <Switch checked={false} disabled />
          </div>

          <div className="flex items-center gap-3 py-3.5 opacity-45 pointer-events-none">
            <div className="w-8 h-8 rounded-lg bg-slate-100 text-slate-400 flex items-center justify-center shrink-0">
              <MessageCircle className="h-4 w-4" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-slate-900 font-sans">WhatsApp</p>
              <p className="text-xs text-slate-500 truncate font-sans">
                {profile.phone_number || 'Not set'}
              </p>
            </div>
            <Switch checked={false} disabled />
          </div>

          {/* Telegram — account linking, not a phone number, so a pill
              Link/Unlink button replaces the switch used by other rows. */}
          <div className="flex items-center gap-3 py-3.5 last:pb-0">
            <div className="w-8 h-8 rounded-lg bg-sky-50 text-sky-600 flex items-center justify-center shrink-0">
              <Send className="h-4 w-4" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-slate-900 font-sans">Telegram</p>
              <p className={`text-xs font-sans ${isTelegramLinked ? 'text-emerald-600' : 'text-slate-500'}`}>
                {isTelegramLinked ? 'Linked' : 'Not linked'}
              </p>
            </div>
            {isTelegramLinked ? (
              <Button
                variant="outline"
                size="sm"
                className="h-7 px-4 text-xs rounded-full border-slate-300"
                disabled={unlinkingTelegram}
                onClick={handleUnlinkTelegram}
              >
                {unlinkingTelegram ? 'Unlinking...' : 'Unlink'}
              </Button>
            ) : (
              <Button
                variant="outline"
                size="sm"
                className="h-7 px-4 text-xs rounded-full border-slate-300"
                disabled={linkingTelegram}
                onClick={handleLinkTelegram}
              >
                {linkingTelegram ? 'Opening...' : 'Link'}
              </Button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default NotificationSettingsDialog;
