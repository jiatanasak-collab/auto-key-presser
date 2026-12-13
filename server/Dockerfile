FROM golang:1.22-alpine AS build
WORKDIR /src
COPY go.mod main.go ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /akp-vpn .

FROM scratch
COPY --from=build /akp-vpn /akp-vpn
USER 65534:65534
EXPOSE 8080
ENTRYPOINT ["/akp-vpn"]
