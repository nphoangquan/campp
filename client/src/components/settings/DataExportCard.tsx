import { useState } from 'react';
import { toast } from 'sonner';
import { Card } from './kit';
import { toolsApi } from '../../services/api/community.api';

/** Download everything Camp keeps about you, as one JSON file. */
export default function DataExportCard() {
  const [busy, setBusy] = useState(false);
  const download = async () => {
    setBusy(true);
    try {
      const { blob, filename } = await toolsApi.exportMyData();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      toast.success('Your data is downloading');
    } catch (err) {
      // the error comes back as a blob too
      let text = "Couldn't prepare your data. Try again.";
      const data = (err as { response?: { data?: Blob } })?.response?.data;
      if (data instanceof Blob) {
        try {
          text = JSON.parse(await data.text()).error ?? text;
        } catch {
          /* keep the generic text */
        }
      }
      toast.error(text);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card
      title="Your data"
      description="Download your profile, settings, servers, friends and every message you’ve written, as a JSON file. Other people’s messages aren’t included."
      action={
        <button
          type="button"
          onClick={() => void download()}
          disabled={busy}
          className="btn-secondary text-sm h-9 py-0 shrink-0 disabled:opacity-50"
        >
          {busy ? 'Preparing…' : 'Download my data'}
        </button>
      }
    />
  );
}
