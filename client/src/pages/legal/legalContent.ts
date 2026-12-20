/**
 * Text of the Terms of Service and Privacy Policy, in English and Vietnamese. Each statement must
 * stay true of the code: when what Camp stores or shares changes, change it here too, and bump
 * TERMS_VERSION in server/src/config/legal.ts so everyone is asked to agree again.
 *
 * [OPERATOR], [CONTACT EMAIL] and [SERVER LOCATION] are filled in before Camp opens to the public
 * (docs/legal.md); LegalPage highlights them until then.
 */

export type Lang = 'en' | 'vi';
/** A paragraph, or a list when it is an array. */
export type Block = string | string[];
export interface Section {
  id: string;
  heading: string;
  body: Block[];
}
export interface LegalDoc {
  title: string;
  updated: string;
  intro: string;
  sections: Section[];
}

/** Shown as "Last updated"; keep in step with TERMS_VERSION on the server. */
export const LEGAL_UPDATED = '2026-12-16';

const privacyEn: LegalDoc = {
  title: 'Privacy Policy',
  updated: 'Last updated 16 December 2026',
  intro:
    'This policy explains what Camp keeps about you, why, who else sees it, how long it is kept and how to get it back or have it removed.',
  sections: [
    {
      id: 'who',
      heading: 'Who runs Camp',
      body: [
        'Camp is run by [OPERATOR] ("we"). We decide how your data is used and are responsible for it. Questions, requests and complaints go to [CONTACT EMAIL].',
      ],
    },
    {
      id: 'collect',
      heading: 'What we keep',
      body: [
        [
          'Account: your email address, username, display name and password. The password is stored only as a one-way hash, so nobody can read it, us included.',
          'Profile: avatar, banner, status, the short activity text you set, and per-server nicknames and pictures.',
          'What you post: messages, direct messages, files, reactions, poll votes and events. When you edit a message, earlier versions are kept so moderators can see what was changed.',
          'Connections: friends, friend requests, people you blocked, the servers you joined and how (for example which invite).',
          'Signed-in devices: for each device, its IP address, the browser and system it reports, and when it was last used. You can see and sign out these devices in Settings, My account.',
          'Settings: notification choices, keywords and quiet hours (including your time zone), privacy choices, and push notification subscriptions if you turned them on.',
          'Safety: reports you send (with a copy of the reported message) and moderation actions taken in a server.',
          'Purchases of Camp Plus: order number, plan, price, way of paying, time, status and the payment’s reference number. We never see or keep your card or bank account details.',
        ],
        'We do not ask for your date of birth, phone number, real name or location, and we do not use analytics or tracking tools.',
      ],
    },
    {
      id: 'why',
      heading: 'Why we use it',
      body: [
        'Only to run Camp: to sign you in and keep your account safe, deliver messages and calls, show your profile to the people you talk with, send the emails and notifications you asked for, and keep servers safe from abuse. You give your consent when you sign up and can withdraw it at any time by deleting your account.',
      ],
    },
    {
      id: 'share',
      heading: 'Who else sees it',
      body: [
        'Other people on Camp see what you share with them: your profile, and your messages in the servers and conversations you are part of. Server owners and moderators also see the moderation information for their server.',
        'Camp relies on a few services that handle data for us and only for this purpose:',
        [
          'An email provider, which delivers the codes we send for sign-up, password reset and account deletion.',
          'File storage (Cloudflare R2 or a similar service), when files are not kept on our own server.',
          'Cloudflare, which relays voice and video when a direct connection is not possible, and Google and Cloudflare STUN servers, which help devices find each other for calls.',
          'The push service of your browser (Google, Mozilla, Apple or Microsoft), which carries notifications with the sender name and up to 140 characters of the message.',
          'payOS, VNPAY or PayPal, when you buy Camp Plus and choose one of them. You pay on their page, under their own privacy policy. We send them the order number and the amount, and VNPAY also needs your IP address.',
          'Sentry, if turned on, which receives error reports. We switch off everything personal in them: no name, email, IP address, cookies or message text.',
        ],
        'Voice and video calls go directly between the people in the call, so they can see each other’s IP address. When a message contains a link, our server fetches the page to build a preview, and your browser loads the preview image from that site, which then sees your IP address. You can turn link previews off in Settings, Chat.',
        'Our servers are located in [SERVER LOCATION]. We hand over data to authorities only when Vietnamese law requires it.',
      ],
    },
    {
      id: 'cookies',
      heading: 'Cookies and browser storage',
      body: [
        'Camp sets one cookie, which keeps you signed in for 7 days. It cannot be read by scripts on the page and is only sent to Camp. Your browser also keeps your display preferences (theme, volume, layout) on your own device. Camp sets no other cookies.',
      ],
    },
    {
      id: 'keep',
      heading: 'How long we keep it',
      body: [
        [
          'Your account and what you post: until you delete them.',
          'A signed-in device: until you sign out, or 7 days after it was last used.',
          'Sign-up details waiting for the email code, and the codes themselves: 10 minutes.',
          'A deleted message: its text is removed at once and its files within 7 days.',
          'Records of purchases: as long as accounting and tax rules require, also after you delete your account.',
          'Backups of the database: 14 days, so deleted data can remain in a backup for up to 14 days.',
        ],
      ],
    },
    {
      id: 'rights',
      heading: 'Your rights',
      body: [
        [
          'See and download your data: Settings, My account, Download my data.',
          'Correct it: edit your profile and settings at any time.',
          'Delete it: delete your messages, or your whole account in Settings, My account.',
          'Withdraw consent: delete your account. This does not undo what was done before.',
          'Object or complain: write to [CONTACT EMAIL]. You can also complain to the authority in charge of personal data protection in Vietnam (the Department of Cybersecurity and High-tech Crime Prevention, Ministry of Public Security).',
        ],
        'We answer requests within the time Vietnamese law sets.',
      ],
    },
    {
      id: 'delete',
      heading: 'Deleting your account',
      body: [
        'When you delete your account, your email, username, name, pictures, friends, devices, notifications and settings are removed, you leave every server, and nobody can find or message the account again. Messages you sent stay in their conversations under the name "Deleted User", so that conversations still make sense for everyone else; delete them first if you want them gone. Records of purchases are kept without your name or email. If you own a server, hand it over or delete it before deleting your account.',
      ],
    },
    {
      id: 'age',
      heading: 'Age',
      body: [
        'Camp is for people aged 16 and over. If we learn that an account belongs to someone younger, we delete it.',
      ],
    },
    {
      id: 'security',
      heading: 'Security',
      body: [
        'Connections are encrypted, passwords are hashed, two-factor sign-in is available, and the app blocks scripts that are not ours. No system is perfectly safe; if a breach puts your data at risk, we will tell you and the authorities as the law requires.',
      ],
    },
    {
      id: 'changes',
      heading: 'Changes to this policy',
      body: [
        'When this policy changes in a way that matters, we update the date above and ask you to agree again the next time you open Camp.',
      ],
    },
  ],
};

const privacyVi: LegalDoc = {
  title: 'Chính sách quyền riêng tư',
  updated: 'Cập nhật lần cuối ngày 16 tháng 12 năm 2026',
  intro:
    'Chính sách này giải thích Camp lưu gì về bạn, để làm gì, ai khác thấy được, giữ trong bao lâu và cách bạn lấy lại hoặc yêu cầu xoá.',
  sections: [
    {
      id: 'who',
      heading: 'Ai vận hành Camp',
      body: [
        'Camp do [OPERATOR] ("chúng tôi") vận hành. Chúng tôi quyết định cách dữ liệu của bạn được dùng và chịu trách nhiệm về việc đó. Câu hỏi, yêu cầu và khiếu nại xin gửi tới [CONTACT EMAIL].',
      ],
    },
    {
      id: 'collect',
      heading: 'Chúng tôi lưu những gì',
      body: [
        [
          'Tài khoản: địa chỉ email, tên người dùng, tên hiển thị và mật khẩu. Mật khẩu chỉ được lưu dưới dạng mã băm một chiều, nên không ai đọc được, kể cả chúng tôi.',
          'Hồ sơ: ảnh đại diện, ảnh bìa, trạng thái, dòng hoạt động bạn tự đặt, cùng biệt danh và ảnh riêng trong từng server.',
          'Nội dung bạn đăng: tin nhắn, tin nhắn riêng, tệp, biểu cảm, lượt bình chọn và sự kiện. Khi bạn sửa một tin nhắn, các bản trước vẫn được giữ để người quản lý xem được đã sửa gì.',
          'Kết nối: bạn bè, lời mời kết bạn, người bạn đã chặn, các server bạn tham gia và cách tham gia (ví dụ qua lời mời nào).',
          'Thiết bị đang đăng nhập: với mỗi thiết bị, địa chỉ IP, trình duyệt và hệ điều hành mà thiết bị báo, và lần dùng gần nhất. Bạn xem và đăng xuất các thiết bị này trong Settings, mục My account.',
          'Cài đặt: lựa chọn thông báo, từ khoá và giờ yên lặng (gồm múi giờ của bạn), lựa chọn quyền riêng tư, và đăng ký thông báo đẩy nếu bạn bật.',
          'An toàn: các báo cáo bạn gửi (kèm bản sao tin nhắn bị báo cáo) và các thao tác kiểm duyệt trong server.',
          'Giao dịch mua Camp Plus: mã đơn, gói, giá, cách thanh toán, thời gian, trạng thái và mã tham chiếu của khoản thanh toán. Chúng tôi không bao giờ thấy hay lưu thông tin thẻ hoặc tài khoản ngân hàng của bạn.',
        ],
        'Chúng tôi không hỏi ngày sinh, số điện thoại, tên thật hay vị trí của bạn, và không dùng công cụ phân tích hay theo dõi.',
      ],
    },
    {
      id: 'why',
      heading: 'Chúng tôi dùng để làm gì',
      body: [
        'Chỉ để vận hành Camp: đăng nhập và giữ an toàn tài khoản, chuyển tin nhắn và cuộc gọi, hiện hồ sơ của bạn cho người bạn trò chuyện, gửi email và thông báo bạn đã yêu cầu, và bảo vệ server khỏi lạm dụng. Bạn đồng ý khi đăng ký và có thể rút lại bất cứ lúc nào bằng cách xoá tài khoản.',
      ],
    },
    {
      id: 'share',
      heading: 'Ai khác thấy dữ liệu',
      body: [
        'Người khác trên Camp thấy những gì bạn chia sẻ với họ: hồ sơ của bạn, và tin nhắn trong các server và cuộc trò chuyện bạn tham gia. Chủ server và người kiểm duyệt cũng thấy thông tin kiểm duyệt của server họ quản lý.',
        'Camp dùng một số dịch vụ xử lý dữ liệu thay chúng tôi, và chỉ cho mục đích này:',
        [
          'Nhà cung cấp email, gửi các mã dùng khi đăng ký, đặt lại mật khẩu và xoá tài khoản.',
          'Nơi lưu trữ tệp (Cloudflare R2 hoặc dịch vụ tương tự), khi tệp không lưu trên chính máy chủ của chúng tôi.',
          'Cloudflare, chuyển tiếp thoại và video khi hai bên không kết nối thẳng được; máy chủ STUN của Google và Cloudflare giúp các thiết bị tìm thấy nhau khi gọi.',
          'Dịch vụ thông báo đẩy của trình duyệt (Google, Mozilla, Apple hoặc Microsoft), chuyển thông báo gồm tên người gửi và tối đa 140 ký tự của tin nhắn.',
          'payOS, VNPAY hoặc PayPal, khi bạn mua Camp Plus và chọn một trong số đó. Bạn thanh toán trên trang của họ, theo chính sách quyền riêng tư của họ. Chúng tôi gửi cho họ mã đơn và số tiền; riêng VNPAY cần thêm địa chỉ IP của bạn.',
          'Sentry, nếu được bật, nhận báo cáo lỗi. Chúng tôi tắt mọi thông tin cá nhân trong đó: không có tên, email, địa chỉ IP, cookie hay nội dung tin nhắn.',
        ],
        'Cuộc gọi thoại và video đi thẳng giữa những người trong cuộc gọi, nên họ thấy được địa chỉ IP của nhau. Khi tin nhắn có đường link, máy chủ của chúng tôi tải trang đó để tạo bản xem trước, và trình duyệt của bạn tải ảnh xem trước từ trang đó, nên trang đó thấy địa chỉ IP của bạn. Bạn có thể tắt xem trước link trong Settings, mục Chat.',
        'Máy chủ của chúng tôi đặt tại [SERVER LOCATION]. Chúng tôi chỉ cung cấp dữ liệu cho cơ quan nhà nước khi pháp luật Việt Nam yêu cầu.',
      ],
    },
    {
      id: 'cookies',
      heading: 'Cookie và bộ nhớ trình duyệt',
      body: [
        'Camp đặt một cookie duy nhất để giữ bạn đăng nhập trong 7 ngày. Script trên trang không đọc được cookie này, và nó chỉ được gửi tới Camp. Trình duyệt của bạn cũng lưu các tuỳ chọn hiển thị (giao diện, âm lượng, bố cục) ngay trên thiết bị của bạn. Camp không đặt cookie nào khác.',
      ],
    },
    {
      id: 'keep',
      heading: 'Giữ trong bao lâu',
      body: [
        [
          'Tài khoản và nội dung bạn đăng: cho tới khi bạn xoá.',
          'Một thiết bị đang đăng nhập: cho tới khi bạn đăng xuất, hoặc 7 ngày sau lần dùng cuối.',
          'Thông tin đăng ký đang chờ mã email, và chính các mã đó: 10 phút.',
          'Tin nhắn đã xoá: nội dung bị xoá ngay, tệp đính kèm bị xoá trong vòng 7 ngày.',
          'Thông tin giao dịch mua: theo thời hạn mà quy định về kế toán và thuế yêu cầu, kể cả sau khi bạn xoá tài khoản.',
          'Bản sao lưu cơ sở dữ liệu: 14 ngày, nên dữ liệu đã xoá có thể còn trong bản sao lưu tối đa 14 ngày.',
        ],
      ],
    },
    {
      id: 'rights',
      heading: 'Quyền của bạn',
      body: [
        [
          'Xem và tải dữ liệu của bạn: vào Settings, mục My account, chọn Download my data.',
          'Sửa dữ liệu: chỉnh hồ sơ và cài đặt bất cứ lúc nào.',
          'Xoá dữ liệu: xoá tin nhắn, hoặc xoá cả tài khoản trong Settings, mục My account.',
          'Rút lại sự đồng ý: xoá tài khoản. Việc này không ảnh hưởng tới những gì đã xử lý trước đó.',
          'Phản đối hoặc khiếu nại: viết thư tới [CONTACT EMAIL]. Bạn cũng có thể khiếu nại tới cơ quan chuyên trách bảo vệ dữ liệu cá nhân của Việt Nam (Cục An ninh mạng và phòng, chống tội phạm sử dụng công nghệ cao, Bộ Công an).',
        ],
        'Chúng tôi trả lời yêu cầu trong thời hạn pháp luật Việt Nam quy định.',
      ],
    },
    {
      id: 'delete',
      heading: 'Xoá tài khoản',
      body: [
        'Khi bạn xoá tài khoản, email, tên người dùng, tên hiển thị, ảnh, bạn bè, thiết bị, thông báo và cài đặt của bạn bị xoá, bạn rời mọi server, và không ai tìm thấy hay nhắn tin cho tài khoản đó được nữa. Tin nhắn bạn đã gửi vẫn nằm trong cuộc trò chuyện dưới tên "Deleted User", để cuộc trò chuyện vẫn dễ hiểu với người khác; hãy xoá chúng trước nếu bạn muốn. Thông tin giao dịch mua được giữ lại nhưng không kèm tên hay email của bạn. Nếu bạn là chủ một server, hãy chuyển quyền chủ hoặc xoá server đó trước khi xoá tài khoản.',
      ],
    },
    {
      id: 'age',
      heading: 'Độ tuổi',
      body: [
        'Camp dành cho người từ đủ 16 tuổi trở lên. Nếu biết một tài khoản thuộc về người nhỏ tuổi hơn, chúng tôi sẽ xoá tài khoản đó.',
      ],
    },
    {
      id: 'security',
      heading: 'Bảo mật',
      body: [
        'Kết nối được mã hoá, mật khẩu được băm, có đăng nhập hai bước, và ứng dụng chặn mọi script không phải của chúng tôi. Không hệ thống nào an toàn tuyệt đối; nếu một sự cố làm dữ liệu của bạn gặp nguy cơ, chúng tôi sẽ báo cho bạn và cơ quan có thẩm quyền theo quy định của pháp luật.',
      ],
    },
    {
      id: 'changes',
      heading: 'Thay đổi chính sách',
      body: [
        'Khi chính sách này thay đổi ở điểm quan trọng, chúng tôi cập nhật ngày ở trên và đề nghị bạn đồng ý lại vào lần tới bạn mở Camp.',
      ],
    },
  ],
};

const termsEn: LegalDoc = {
  title: 'Terms of Service',
  updated: 'Last updated 16 December 2026',
  intro:
    'These terms are the agreement between you and [OPERATOR] for using Camp. By creating an account you confirm you are 16 or older and agree to them and to the Privacy Policy.',
  sections: [
    {
      id: 'account',
      heading: 'Your account',
      body: [
        [
          'You must be 16 or older to use Camp.',
          'Give a real email address that you can read, and keep your password to yourself. You are responsible for what happens under your account.',
          'One account belongs to one person. Do not sell, lend or share it.',
        ],
      ],
    },
    {
      id: 'content',
      heading: 'What you post',
      body: [
        'What you post stays yours. You let us store, copy and show it only as needed to run Camp: to deliver it to the people you send it to and keep it in its conversation. You are responsible for what you post and must have the right to post it.',
      ],
    },
    {
      id: 'rules',
      heading: 'Rules',
      body: [
        'Do not use Camp to:',
        [
          'break Vietnamese law or the law where you live;',
          'harass, threaten or bully anyone, or encourage hatred or violence;',
          'post sexual content involving anyone under 18, or sexual content shared without consent;',
          'share someone’s private information without their permission;',
          'pretend to be someone else, or mislead people about who you are;',
          'send spam, scams, malware, or anything that infringes someone else’s rights;',
          'attack, overload or try to get around the limits and security of Camp.',
        ],
        'Server owners set extra rules for their servers and are responsible for moderating them.',
      ],
    },
    {
      id: 'moderation',
      heading: 'Reports and moderation',
      body: [
        'You can report messages and people. We may remove content and limit, suspend or close accounts that break these terms, and we cooperate with the authorities when the law requires it.',
      ],
    },
    {
      id: 'service',
      heading: 'The service',
      body: [
        'Camp is free to use and provided as it is; Camp Plus is an optional paid extra. We work to keep it running and safe but cannot promise it will never be interrupted, lose data or have bugs. We may change features or stop the service; if we stop it, we will tell you in advance so you can download your data.',
      ],
    },
    {
      id: 'plus',
      heading: 'Camp Plus and refunds',
      body: [
        [
          'Camp Plus adds extras to your account for the time you buy: 30 or 365 days. Settings, Camp Plus shows what is included and the price before you pay.',
          'You pay once. Nothing renews by itself. Buying again adds the new days after the ones you still have.',
          'The days start when we receive the payment, usually within a few minutes. If they have not arrived after a day, write to [CONTACT EMAIL] with your order number.',
          'Refunds: if Camp Plus does not work because of a fault on our side, or you paid twice by mistake, write to [CONTACT EMAIL] within 7 days of paying and we return the money the way you paid. The days of a refunded purchase are taken back.',
          'When Plus ends, your account and everything you already sent stay; only the extras stop.',
          'Plus belongs to one account and cannot be moved or sold. Deleting your account ends it without a refund.',
        ],
        'Payments are handled by payOS, VNPAY or PayPal on their own pages.',
      ],
    },
    {
      id: 'liability',
      heading: 'Liability',
      body: [
        'As far as the law allows, we are not liable for indirect losses, for what other people post, or for losses caused by things outside our control. Nothing in these terms limits rights you have under consumer protection law.',
      ],
    },
    {
      id: 'ending',
      heading: 'Leaving Camp',
      body: [
        'You can delete your account at any time in Settings; the Privacy Policy explains what happens to your data. We may close an account that seriously or repeatedly breaks these terms.',
      ],
    },
    {
      id: 'law',
      heading: 'Law and disputes',
      body: [
        'These terms follow Vietnamese law. If a dispute comes up, please write to us first at [CONTACT EMAIL] so we can try to settle it; otherwise it goes to a competent court of Vietnam.',
      ],
    },
    {
      id: 'changes',
      heading: 'Changes to these terms',
      body: [
        'When these terms change in a way that matters, we update the date above and ask you to agree again the next time you open Camp. If you do not agree, you can delete your account.',
      ],
    },
  ],
};

const termsVi: LegalDoc = {
  title: 'Điều khoản sử dụng',
  updated: 'Cập nhật lần cuối ngày 16 tháng 12 năm 2026',
  intro:
    'Điều khoản này là thoả thuận giữa bạn và [OPERATOR] khi bạn dùng Camp. Khi tạo tài khoản, bạn xác nhận mình từ đủ 16 tuổi và đồng ý với điều khoản này cùng Chính sách quyền riêng tư.',
  sections: [
    {
      id: 'account',
      heading: 'Tài khoản của bạn',
      body: [
        [
          'Bạn phải từ đủ 16 tuổi trở lên để dùng Camp.',
          'Dùng địa chỉ email thật mà bạn đọc được, và giữ mật khẩu cho riêng mình. Bạn chịu trách nhiệm về những gì diễn ra dưới tài khoản của bạn.',
          'Mỗi tài khoản thuộc về một người. Không bán, cho mượn hay dùng chung tài khoản.',
        ],
      ],
    },
    {
      id: 'content',
      heading: 'Nội dung bạn đăng',
      body: [
        'Nội dung bạn đăng vẫn thuộc về bạn. Bạn cho phép chúng tôi lưu, sao chép và hiển thị nó trong chừng mực cần để vận hành Camp: chuyển tới người bạn gửi và giữ trong cuộc trò chuyện. Bạn chịu trách nhiệm về nội dung mình đăng và phải có quyền đăng nó.',
      ],
    },
    {
      id: 'rules',
      heading: 'Quy tắc',
      body: [
        'Không dùng Camp để:',
        [
          'vi phạm pháp luật Việt Nam hoặc pháp luật nơi bạn sống;',
          'quấy rối, đe doạ, bắt nạt người khác, hoặc kích động thù ghét hay bạo lực;',
          'đăng nội dung tình dục liên quan tới người dưới 18 tuổi, hoặc nội dung tình dục chia sẻ khi chưa có sự đồng ý;',
          'chia sẻ thông tin riêng tư của người khác khi chưa được phép;',
          'giả mạo người khác, hoặc gây hiểu nhầm về việc bạn là ai;',
          'gửi tin rác, lừa đảo, phần mềm độc hại, hoặc bất cứ thứ gì xâm phạm quyền của người khác;',
          'tấn công, làm quá tải, hoặc tìm cách vượt qua giới hạn và cơ chế bảo mật của Camp.',
        ],
        'Chủ server có thể đặt thêm quy tắc cho server của mình và chịu trách nhiệm kiểm duyệt server đó.',
      ],
    },
    {
      id: 'moderation',
      heading: 'Báo cáo và kiểm duyệt',
      body: [
        'Bạn có thể báo cáo tin nhắn và người dùng. Chúng tôi có thể gỡ nội dung và hạn chế, tạm khoá hoặc đóng tài khoản vi phạm điều khoản này, và phối hợp với cơ quan có thẩm quyền khi pháp luật yêu cầu.',
      ],
    },
    {
      id: 'service',
      heading: 'Dịch vụ',
      body: [
        'Camp dùng miễn phí và được cung cấp theo hiện trạng; Camp Plus là phần trả phí không bắt buộc. Chúng tôi cố gắng giữ dịch vụ chạy ổn định và an toàn, nhưng không thể cam kết dịch vụ không bao giờ gián đoạn, mất dữ liệu hay có lỗi. Chúng tôi có thể thay đổi tính năng hoặc ngừng dịch vụ; nếu ngừng, chúng tôi sẽ báo trước để bạn tải dữ liệu về.',
      ],
    },
    {
      id: 'plus',
      heading: 'Camp Plus và hoàn tiền',
      body: [
        [
          'Camp Plus thêm quyền lợi cho tài khoản của bạn trong thời gian bạn mua: 30 hoặc 365 ngày. Mục Camp Plus trong Settings cho biết gói gồm những gì và giá bao nhiêu trước khi bạn thanh toán.',
          'Bạn trả một lần. Không có gì tự động gia hạn. Mua thêm thì số ngày mới được cộng sau số ngày bạn đang còn.',
          'Thời gian bắt đầu khi chúng tôi nhận được tiền, thường trong vài phút. Nếu sau một ngày vẫn chưa được cộng, hãy viết thư tới [CONTACT EMAIL] kèm mã đơn.',
          'Hoàn tiền: nếu Camp Plus không hoạt động do lỗi của chúng tôi, hoặc bạn lỡ trả hai lần, hãy viết thư tới [CONTACT EMAIL] trong vòng 7 ngày kể từ khi trả tiền, chúng tôi sẽ hoàn lại theo đúng cách bạn đã trả. Số ngày của lần mua được hoàn tiền sẽ bị trừ lại.',
          'Khi Plus hết hạn, tài khoản và mọi thứ bạn đã gửi vẫn còn; chỉ các quyền lợi thêm dừng lại.',
          'Plus thuộc về một tài khoản, không chuyển hay bán lại được. Xoá tài khoản thì Plus kết thúc và không được hoàn tiền.',
        ],
        'Việc thanh toán do payOS, VNPAY hoặc PayPal xử lý trên trang của họ.',
      ],
    },
    {
      id: 'liability',
      heading: 'Trách nhiệm',
      body: [
        'Trong phạm vi pháp luật cho phép, chúng tôi không chịu trách nhiệm về thiệt hại gián tiếp, về nội dung người khác đăng, hay về thiệt hại do những việc ngoài tầm kiểm soát của chúng tôi. Điều khoản này không làm mất các quyền bạn có theo pháp luật bảo vệ quyền lợi người tiêu dùng.',
      ],
    },
    {
      id: 'ending',
      heading: 'Rời Camp',
      body: [
        'Bạn có thể xoá tài khoản bất cứ lúc nào trong Cài đặt; Chính sách quyền riêng tư giải thích điều gì xảy ra với dữ liệu của bạn. Chúng tôi có thể đóng tài khoản vi phạm điều khoản này nghiêm trọng hoặc nhiều lần.',
      ],
    },
    {
      id: 'law',
      heading: 'Luật áp dụng và tranh chấp',
      body: [
        'Điều khoản này theo pháp luật Việt Nam. Nếu có tranh chấp, xin viết thư cho chúng tôi trước qua [CONTACT EMAIL] để cùng giải quyết; nếu không giải quyết được, tranh chấp do toà án có thẩm quyền của Việt Nam giải quyết.',
      ],
    },
    {
      id: 'changes',
      heading: 'Thay đổi điều khoản',
      body: [
        'Khi điều khoản này thay đổi ở điểm quan trọng, chúng tôi cập nhật ngày ở trên và đề nghị bạn đồng ý lại vào lần tới bạn mở Camp. Nếu không đồng ý, bạn có thể xoá tài khoản.',
      ],
    },
  ],
};

export const LEGAL_DOCS = {
  terms: { en: termsEn, vi: termsVi },
  privacy: { en: privacyEn, vi: privacyVi },
} as const;

export type LegalKind = keyof typeof LEGAL_DOCS;
