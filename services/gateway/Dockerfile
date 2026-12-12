FROM golang:1.27-trixie AS builder
WORKDIR /src
COPY go.* ./
RUN go mod download
COPY main.go .
RUN CGO_ENABLED=0 go build -trimpath -o /gateway .
FROM scratch
COPY --from=builder /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/
COPY --from=builder /gateway /gateway
ENTRYPOINT ["/gateway"]
