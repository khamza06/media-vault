// These structured candidates must never require artwork. Fail instead of hiding it.
export default function Image(): never { throw new Error('Unexpected image in isolated catalog fixture') }
