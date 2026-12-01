// Wrapper function for Plausible event

export default function trackEvent(eventName: string, props: Record<string, unknown> = {}) {
    window.plausible = window.plausible || function (...args: unknown[]) {
        (window.plausible!.q = window.plausible!.q || []).push(args);
    };
    window.plausible(eventName, {props: props});
    if (window.posthog) {
        window.posthog.capture(eventName, props);
    }
}
