/**
 * Camp's icon set: Phosphor, drawn "bold" by default so 16–20px icons read solid and rounded
 * (closer to Discord's filled feel than a hairline set). Pass weight="fill" for an "on" state.
 * Names mirror what the app already used, so components import from here, not from a library.
 */
import { forwardRef, type ComponentType } from 'react';
import type { IconProps, IconWeight } from '@phosphor-icons/react';
import {
  ArrowDown as PhArrowDown,
  ArrowRight as PhArrowRight,
  ArrowUp as PhArrowUp,
  ArrowsInSimple,
  ArrowsOutSimple,
  ArrowBendUpLeft,
  AirplaneTilt,
  Basketball,
  Clock as PhClock,
  FlagBanner,
  ForkKnife,
  HandWaving as PhHandWaving,
  Heart as PhHeart,
  Lightbulb as PhLightbulb,
  PawPrint as PhPawPrint,
  UploadSimple,
  At,
  Bell as PhBell,
  CaretDown,
  CaretLeft,
  CaretRight,
  ChatCircle,
  Check as PhCheck,
  Checks,
  ClipboardText,
  Copy as PhCopy,
  Crown as PhCrown,
  DoorOpen as PhDoorOpen,
  DotsThree,
  DotsThreeVertical,
  Eye as PhEye,
  EyeSlash,
  FileText as PhFileText,
  Gavel as PhGavel,
  GearSix,
  Hash as PhHash,
  Headphones as PhHeadphones,
  Image as PhImage,
  ImageSquare,
  Keyboard as PhKeyboard,
  LinkSimple,
  List,
  Lock as PhLock,
  LockOpen,
  MagnifyingGlass,
  Microphone,
  MicrophoneSlash,
  Monitor as PhMonitor,
  MonitorArrowUp,
  Moon as PhMoon,
  Palette as PhPalette,
  Robot as PhRobot,
  ShieldCheck as PhShieldCheck,
  ChartLine as PhChartLine,
  WebhooksLogo as PhWebhooks,
  Desktop as PhDesktop,
  PaintBrush,
  Paperclip as PhPaperclip,
  Pause as PhPause,
  PencilSimple,
  PhoneDisconnect,
  Play as PhPlay,
  Plus as PhPlus,
  Prohibit,
  PushPin,
  Scroll,
  Shield as PhShield,
  SignOut,
  SlidersHorizontal as PhSlidersHorizontal,
  Smiley,
  SmileySticker,
  QrCode as PhQrCode,
  CreditCard as PhCreditCard,
  PaypalLogo as PhPaypalLogo,
  SpeakerHigh,
  Sun as PhSun,
  Tag as PhTag,
  Trash,
  User as PhUser,
  UserCircle as PhUserCircle,
  UserMinus as PhUserMinus,
  UserPlus as PhUserPlus,
  Users as PhUsers,
  VideoCamera,
  VideoCameraSlash,
  X as PhX,
  ChartBarHorizontal,
  CalendarBlank,
  MapPin as PhMapPin,
  Star as PhStar,
  Compass as PhCompass,
  FolderSimple as PhFolderSimple,
  BellSlash as PhBellSlash,
  Fingerprint as PhFingerprint,
  ArrowsInLineVertical as PhArrowsInLineVertical,
  ArrowsOutLineVertical as PhArrowsOutLineVertical,
  GameController as PhGameController,
  Trophy as PhTrophy,
  BookOpen as PhBookOpen,
  GraduationCap as PhGraduationCap,
  Code as PhCode,
  Briefcase as PhBriefcase,
  MusicNotes as PhMusicNotes,
  Megaphone as PhMegaphone,
  Question as PhQuestion,
  Shuffle as PhShuffle,
  MagnifyingGlassPlus,
  Minus as PhMinus,
  MagnifyingGlassMinus,
  DownloadSimple,
  ArrowSquareOut,
  CellSignalFull,
  CellSignalLow,
  Confetti as PhConfetti,
  Waveform as PhWaveform,
} from '@phosphor-icons/react';

/**
 * Only bold and fill exist in the build (vite.config.ts drops the other weights), so only those
 * can be asked for. Lucide-era props (e.g. strokeWidth) are accepted and ignored.
 */
type CampWeight = Extract<IconWeight, 'bold' | 'fill'>;
type CampIconProps = Omit<IconProps, 'weight'> & { weight?: CampWeight; strokeWidth?: number | string };

function make(Icon: ComponentType<IconProps>, defaultWeight: CampWeight = 'bold') {
  const C = forwardRef<SVGSVGElement, CampIconProps>(function CampIcon({ weight, strokeWidth: _sw, ...rest }, ref) {
    return <Icon ref={ref} weight={weight ?? defaultWeight} {...rest} />;
  });
  return C;
}

export const ArrowDown = make(PhArrowDown);
export const ArrowRight = make(PhArrowRight);
export const ArrowUp = make(PhArrowUp);
export const AtSign = make(At);
export const Ban = make(Prohibit);
export const Bell = make(PhBell);
export const Check = make(PhCheck);
export const CheckCheck = make(Checks);
export const ChevronDown = make(CaretDown);
export const ChevronLeft = make(CaretLeft);
export const ChevronRight = make(CaretRight);
export const ClipboardList = make(ClipboardText);
export const Copy = make(PhCopy);
export const Crown = make(PhCrown, 'fill');
export const DoorOpen = make(PhDoorOpen);
export const Edit2 = make(PencilSimple);
export const Eye = make(PhEye);
export const EyeOff = make(EyeSlash);
export const FileText = make(PhFileText);
export const Gavel = make(PhGavel);
export const Hash = make(PhHash);
export const Headphones = make(PhHeadphones);
export const Image = make(PhImage);
export const ImagePlus = make(ImageSquare);
export const Keyboard = make(PhKeyboard);
export const Link2 = make(LinkSimple);
export const Lock = make(PhLock);
export const LogOut = make(SignOut);
export const Maximize2 = make(ArrowsOutSimple);
export const Menu = make(List);
export const MessageSquare = make(ChatCircle);
export const Mic = make(Microphone);
export const MicOff = make(MicrophoneSlash);
export const Minimize2 = make(ArrowsInSimple);
export const Monitor = make(MonitorArrowUp);
export const MonitorOff = make(PhMonitor, 'fill');
export const Moon = make(PhMoon);
export const Palette = make(PhPalette);
export const Robot = make(PhRobot);
export const ShieldCheck = make(PhShieldCheck);
export const ChartLine = make(PhChartLine);
export const Webhook = make(PhWebhooks);
export const Desktop = make(PhDesktop);
export const MoreHorizontal = make(DotsThree);
export const MoreVertical = make(DotsThreeVertical);
export const Paintbrush = make(PaintBrush);
export const Paperclip = make(PhPaperclip);
export const Pause = make(PhPause, 'fill');
export const Pencil = make(PencilSimple);
export const PhoneOff = make(PhoneDisconnect, 'fill');
export const Pin = make(PushPin);
export const Play = make(PhPlay, 'fill');
export const Plus = make(PhPlus);
export const Reply = make(ArrowBendUpLeft);
export const ScrollText = make(Scroll);
export const Search = make(MagnifyingGlass);
export const ZoomIn = make(MagnifyingGlassPlus);
export const Minus = make(PhMinus);
export const ZoomOut = make(MagnifyingGlassMinus);
export const Download = make(DownloadSimple);
export const ExternalLink = make(ArrowSquareOut);
export const Settings = make(GearSix);
export const Shield = make(PhShield);
export const SlidersHorizontal = make(PhSlidersHorizontal);
export const Smile = make(Smiley);
export const SmilePlus = make(SmileySticker);
export const QrCode = make(PhQrCode);
export const CreditCard = make(PhCreditCard);
export const Paypal = make(PhPaypalLogo);
export const Sun = make(PhSun);
export const Tag = make(PhTag);
export const Trash2 = make(Trash);
export const Unlock = make(LockOpen);
export const User = make(PhUser);
export const UserCircle = make(PhUserCircle);
export const UserMinus = make(PhUserMinus);
export const UserPlus = make(PhUserPlus);
export const UserRound = make(PhUser);
export const UserX = make(Prohibit);
export const Users = make(PhUsers);
export const Video = make(VideoCamera);
export const VideoOff = make(VideoCameraSlash);
export const Volume2 = make(SpeakerHigh);
export const X = make(PhX);

// Emoji picker categories
export const Clock = make(PhClock);
export const HandWaving = make(PhHandWaving);
export const PawPrint = make(PhPawPrint);
export const Food = make(ForkKnife);
export const Plane = make(AirplaneTilt);
export const Activity = make(Basketball);
export const Lightbulb = make(PhLightbulb);
export const Heart = make(PhHeart);
export const Flag = make(FlagBanner);
export const Upload = make(UploadSimple);

/** Headphones with a slash, for "deafened" (Phosphor has no slashed headphones). */
export const HeadphoneOff = forwardRef<SVGSVGElement, CampIconProps>(function HeadphoneOff(
  { className, ...rest },
  ref
) {
  return (
    <svg ref={ref} viewBox="0 0 256 256" className={className} fill="none" {...(rest as object)}>
      <PhHeadphones weight="bold" size={256} />
      <line x1="40" y1="32" x2="216" y2="224" stroke="currentColor" strokeWidth="18" strokeLinecap="round" />
    </svg>
  );
});
/** Camp Plus in one colour, for rows of plain icons: the Plus flame as an outline, simplified to stay clear at 18px, in Phosphor's bold stroke. */
export const PlusFlame = forwardRef<SVGSVGElement, CampIconProps>(function PlusFlame({ className, ...rest }, ref) {
  return (
    <svg
      ref={ref}
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="2.25"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...(rest as object)}
    >
      <path d="M12.8 2.2c.5 3.6 7 6 7 12a7.8 7.8 0 0 1-15.6 0c0-2.6 1-4.7 2.6-6.4.6 1 1.3 1.6 2.3 2 .2-3.2 1.5-5.8 3.7-7.6Z" />
      <path d="M12 12.6v5M9.5 15.1h5" />
    </svg>
  );
});
export const Poll = make(ChartBarHorizontal);
export const Calendar = make(CalendarBlank);
export const MapPin = make(PhMapPin);
export const Star = make(PhStar);
export const Compass = make(PhCompass);
export const Folder = make(PhFolderSimple);
export const BellOff = make(PhBellSlash);
export const Fingerprint = make(PhFingerprint);
export const CollapseAll = make(PhArrowsInLineVertical);
export const ExpandAll = make(PhArrowsOutLineVertical);
export const Gamepad = make(PhGameController);
export const Trophy = make(PhTrophy);
export const BookOpen = make(PhBookOpen);
export const GraduationCap = make(PhGraduationCap);
export const Code = make(PhCode);
export const Briefcase = make(PhBriefcase);
export const Music = make(PhMusicNotes);
export const Megaphone = make(PhMegaphone);
export const HelpCircle = make(PhQuestion);
export const Shuffle = make(PhShuffle);
export const SignalGood = make(CellSignalFull);
export const SignalWeak = make(CellSignalLow);
export const Confetti = make(PhConfetti);
export const Waveform = make(PhWaveform);
