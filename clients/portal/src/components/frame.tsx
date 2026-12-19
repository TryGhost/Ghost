import { Component } from 'react';
import type { IframeHTMLAttributes, ReactNode } from 'react';
import { createPortal } from 'react-dom';

type FrameProps = IframeHTMLAttributes<HTMLIFrameElement> & {
  head?: ReactNode;
  dataTestId?: string;
  dataDir?: string | undefined;
  dataLang?: string | undefined;
};

export default class Frame extends Component<FrameProps> {
  declare node: HTMLIFrameElement | null;
  declare iframeHtml: HTMLElement | undefined;
  declare iframeHead: HTMLHeadElement | undefined;
  declare iframeRoot: HTMLElement | undefined;

  private get mountedNode() {
    if (!this.node) {
      throw new TypeError('The Portal frame has no iframe node');
    }
    return this.node;
  }

  override componentDidMount() {
    this.mountedNode.addEventListener('load', this.handleLoad);
  }

  handleLoad = () => {
    this.setupFrameBaseStyle();
  };

  override componentDidUpdate(prevProps: FrameProps) {
    if (prevProps.dataLang !== this.props.dataLang) {
      this.setFrameLang();
    }
  }

  setFrameLang() {
    if (!this.iframeHtml) {
      return;
    }
    if (this.props.dataLang) {
      this.iframeHtml.setAttribute('lang', this.props.dataLang);
    } else {
      this.iframeHtml.removeAttribute('lang');
    }
  }

  override componentWillUnmount() {
    this.mountedNode.removeEventListener('load', this.handleLoad);
  }

  setupFrameBaseStyle() {
    const frameDocument = this.mountedNode.contentDocument;
    if (frameDocument) {
      this.iframeHtml = frameDocument.documentElement;
      this.iframeHead = frameDocument.head;
      this.iframeRoot = frameDocument.body;
      this.iframeHtml.setAttribute('dir', String(this.props.dataDir));
      this.setFrameLang();
      this.forceUpdate();
    }
  }

  override render() {
    const {
      children,
      head,
      title = '',
      style = {},
      dataTestId = '',
      dataDir = 'ltr',
      dataLang,
      ...rest
    } = this.props;
    return (
      <iframe
        ref={(node) => (this.node = node)}
        data-testid={dataTestId}
        dir={dataDir}
        frameBorder="0"
        lang={dataLang}
        srcDoc={`<!DOCTYPE html>`}
        style={style}
        title={title}
        {...rest}
      >
        {this.iframeHead && createPortal(head, this.iframeHead)}
        {this.iframeRoot && createPortal(children, this.iframeRoot)}
      </iframe>
    );
  }
}
